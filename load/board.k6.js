/*
 * Load test (k6): API latency under concurrent users, and how long a change takes to reach
 * other people watching the board over WebSockets.
 *
 *   k6 run load/board.k6.js                        # against http://localhost:8080 (compose)
 *   k6 run -e BASE_URL=http://localhost:5173 load/board.k6.js
 *
 * The target must run with RATE_LIMIT_ENABLED=false: every virtual user comes from one IP, so
 * the per-IP limits would otherwise turn the test into a measurement of the limiter.
 *
 * Users are throwaway demo accounts (POST /api/auth/demo/start), created in setup() so their
 * creation isn't counted in the latencies. They expire by themselves after 24 hours.
 *
 * Three scenarios run together:
 * - api: API_VUS users, each in their own workspace, repeatedly loading the board the way the
 *   web app does (me, boards, tasks) and then editing or moving a task, with a 1 s pause
 *   between iterations (a person reading the page, not a tight loop).
 * - listeners: LISTENERS users with one shared board open over its WebSocket.
 * - writer: the board's owner edits a task WRITES_PER_SEC times a second, writing the send time
 *   into the description. Each listener records (receive time - send time) as fanout_latency.
 *   k6 and the server run on the same machine, so both times come from one clock.
 */
import exec from "k6/execution";
import http from "k6/http";
import { check, fail, sleep } from "k6";
import { Counter, Trend } from "k6/metrics";
import { WebSocket } from "k6/websockets";

const BASE_URL = (__ENV.BASE_URL || "http://localhost:8080").replace(/\/$/, "");
// The API refuses writes and WebSocket handshakes from origins other than the app's own.
const ORIGIN = __ENV.ORIGIN || BASE_URL;
const API_VUS = Number(__ENV.API_VUS || 50);
const LISTENERS = Number(__ENV.LISTENERS || 20);
const WRITES_PER_SEC = Number(__ENV.WRITES_PER_SEC || 2);
const RAMP = __ENV.RAMP || "30s";
const HOLD = __ENV.HOLD || "2m";

const seconds = (d) => Number(d.replace(/s$/, "").replace(/(\d+)m$/, (_, m) => String(m * 60)));
const TOTAL_S = seconds(RAMP) + seconds(HOLD);

const fanoutLatency = new Trend("fanout_latency", true);
const fanoutReceived = new Counter("fanout_received");
// Each write should reach every listener: fanout_received / fanout_writes = LISTENERS.
const fanoutWrites = new Counter("fanout_writes");
const wsConnectFailures = new Counter("ws_connect_failures");
const conflicts = new Counter("task_conflicts");

export const options = {
  setupTimeout: "5m",
  scenarios: {
    api: {
      executor: "ramping-vus",
      exec: "apiUser",
      startVUs: 0,
      stages: [
        { duration: RAMP, target: API_VUS },
        { duration: HOLD, target: API_VUS },
      ],
      gracefulRampDown: "10s",
    },
    listeners: {
      executor: "per-vu-iterations",
      exec: "listener",
      vus: LISTENERS,
      iterations: 1,
      maxDuration: `${TOTAL_S + 30}s`,
    },
    writer: {
      executor: "constant-arrival-rate",
      exec: "writer",
      rate: WRITES_PER_SEC,
      timeUnit: "1s",
      // Give the listeners time to connect before the first write.
      startTime: "5s",
      duration: `${TOTAL_S - 10}s`,
      preAllocatedVUs: 1,
      maxVUs: 1,
    },
  },
  // Guard rails, so a regression fails the run. They are not the reported numbers: those are
  // the measured percentiles in the summary.
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{scenario:api}": ["p(95)<500"],
    fanout_latency: ["p(95)<1000"],
    ws_connect_failures: ["count==0"],
  },
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};

// A 409 (someone else changed the task first) is a correct answer, not a failure: two virtual
// users can share an account, and then they race exactly as two browser tabs would.
http.setResponseCallback(http.expectedStatuses({ min: 200, max: 299 }, 409));

function headers(cookie) {
  return { Cookie: cookie, Origin: ORIGIN, "Content-Type": "application/json" };
}

function api(method, path, cookie, body, name) {
  return http.request(method, `${BASE_URL}/api${path}`, body ? JSON.stringify(body) : null, {
    headers: headers(cookie),
    tags: { name: name || `${method} ${path}` },
  });
}

/** A new demo account; returns its session cookie as a Cookie header value. */
function demoAccount() {
  const res = http.post(`${BASE_URL}/api/auth/demo/start`, "{}", {
    headers: { Origin: ORIGIN, "Content-Type": "application/json" },
  });
  if (res.status !== 200) fail(`demo/start: ${res.status} ${res.body}`);
  const cookie = Object.entries(res.cookies)
    .map(([name, values]) => `${name}=${values[0].value}`)
    .join("; ");
  // setup() runs as one VU with one cookie jar; keep each account's cookie out of it.
  http.cookieJar().clear(BASE_URL);
  return cookie;
}

function json(res, what) {
  if (res.status < 200 || res.status > 299) fail(`${what}: ${res.status} ${res.body}`);
  return res.json();
}

export function setup() {
  const apiUsers = [];
  for (let i = 0; i < API_VUS; i++) {
    const cookie = demoAccount();
    const me = json(api("GET", "/v1/me", cookie), "me");
    const workspaceId = me.workspaces[0].id;
    const boards = json(api("GET", `/v1/workspaces/${workspaceId}/boards`, cookie), "boards");
    const board = boards.items[0];
    if (!board) fail("demo account has no boards");
    apiUsers.push({ cookie, workspaceId, boardId: board.id });
  }

  // The shared board: the owner invites every listener as a viewer.
  const owner = demoAccount();
  const me = json(api("GET", "/v1/me", owner), "me");
  const workspaceId = me.workspaces[0].id;
  const board = json(
    api("POST", `/v1/workspaces/${workspaceId}/boards`, owner, { name: "Load test" }),
    "create board",
  );
  const task = json(
    api("POST", `/v1/boards/${board.id}/tasks`, owner, { title: "Fan-out probe" }),
    "create task",
  );
  const listeners = [];
  for (let i = 0; i < LISTENERS; i++) {
    const invite = json(
      api("POST", `/v1/workspaces/${workspaceId}/invites`, owner, { role: "viewer" }),
      "invite",
    );
    const cookie = demoAccount();
    json(api("POST", "/v1/invites/accept", cookie, { token: invite.url.split("#")[1] }), "accept");
    listeners.push(cookie);
  }
  return { apiUsers, fanout: { owner, boardId: board.id, taskId: task.id }, listeners };
}

const STATUSES = ["todo", "inprogress", "done"];
const PRIORITIES = ["low", "medium", "high"];
const pick = (list) => list[Math.floor(Math.random() * list.length)];

export function apiUser(data) {
  const user = data.apiUsers[exec.vu.idInTest % data.apiUsers.length];
  const { cookie, workspaceId, boardId } = user;

  // What the board page loads.
  api("GET", "/v1/me", cookie, null, "GET /me");
  api("GET", `/v1/workspaces/${workspaceId}/boards`, cookie, null, "GET /workspaces/:id/boards");
  const tasks = api("GET", `/v1/boards/${boardId}/tasks`, cookie, null, "GET /boards/:id/tasks");
  check(tasks, { "tasks loaded": (r) => r.status === 200 });
  const items = tasks.status === 200 ? tasks.json().items : [];

  if (items.length > 0) {
    const task = pick(items);
    const res =
      Math.random() < 0.5
        ? api(
            "PATCH",
            `/v1/tasks/${task.id}`,
            cookie,
            {
              version: task.version,
              priority: pick(PRIORITIES),
            },
            "PATCH /tasks/:id",
          )
        : api(
            "POST",
            `/v1/tasks/${task.id}/move`,
            cookie,
            {
              version: task.version,
              status: pick(STATUSES),
              afterId: null,
            },
            "POST /tasks/:id/move",
          );
    if (res.status === 409) conflicts.add(1);
    check(res, { "task saved (or a fair 409)": (r) => r.status === 200 || r.status === 409 });
  }
  sleep(1);
}

export function listener(data) {
  const cookie = data.listeners[exec.vu.idInTest % data.listeners.length];
  const url = `${BASE_URL.replace(/^http/, "ws")}/api/v1/boards/${data.fanout.boardId}/live`;
  const ws = new WebSocket(url, null, { headers: { Cookie: cookie, Origin: ORIGIN } });
  let opened = false;
  ws.onopen = () => {
    opened = true;
  };
  ws.onmessage = (message) => {
    const event = JSON.parse(message.data);
    if (event.type !== "task.upserted") return;
    const sent = /^t=(\d+)$/.exec(event.task.description || "");
    if (!sent) return;
    fanoutLatency.add(Date.now() - Number(sent[1]));
    fanoutReceived.add(1);
  };
  ws.onerror = () => {
    if (!opened) wsConnectFailures.add(1);
  };
  // Stay on the board until the writer has finished.
  setTimeout(() => ws.close(), (TOTAL_S + 5) * 1000);
}

let version = null;
export function writer(data) {
  const { owner, taskId } = data.fanout;
  if (version === null) version = json(api("GET", `/v1/tasks/${taskId}`, owner), "task").version;
  const res = api(
    "PATCH",
    `/v1/tasks/${taskId}`,
    owner,
    { version, description: `t=${Date.now()}` },
    "PATCH /tasks/:id (writer)",
  );
  if (res.status === 200) {
    fanoutWrites.add(1);
    version = res.json().version;
  } else version = null; // refetch next time
}
