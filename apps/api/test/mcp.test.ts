import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  Board,
  CreatedToken,
  PersonalAccessToken,
  Task,
  WorkspaceRole,
} from "@taskplanner/shared";
import type { AddressInfo } from "node:net";
import { afterAll, describe, expect, it } from "vitest";
import { as, createUser, createWorkspace, setupIntegration, TEST_APP_ORIGIN } from "./helpers";

/* Personal access tokens and the MCP server, driven by the official MCP client over HTTP. */
const ctx = setupIntegration();

let baseUrl = "";
/** Listens on a random port the first time it is needed (the app is built per file). */
async function url(): Promise<string> {
  if (!baseUrl) {
    await ctx.app.listen({ host: "127.0.0.1", port: 0 });
    baseUrl = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}/api/mcp`;
  }
  return baseUrl;
}

const clients: Client[] = [];
afterAll(async () => {
  await Promise.all(clients.map((c) => c.close()));
});

async function connect(token: string): Promise<Client> {
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(await url()), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  clients.push(client);
  return client;
}

/** Calls a tool and returns its parsed JSON result, or the error text. */
async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as Array<{ type: string; text: string }>;
  const text = content[0]?.text ?? "";
  return result.isError ? { error: text } : { value: JSON.parse(text) as unknown };
}

type Api = ReturnType<typeof as>;

async function createToken(api: Api, body: Record<string, unknown> = {}) {
  const response = await api.post("/api/v1/tokens", { name: "Claude", scope: "write", ...body });
  expect(response.statusCode).toBe(201);
  return response.json<CreatedToken>();
}

async function fixture() {
  const users = {
    owner: await createUser(ctx, "owner"),
    viewer: await createUser(ctx, "viewer"),
    outsider: await createUser(ctx, "outsider"),
  };
  const roles: Array<[string, WorkspaceRole]> = [
    [users.owner, "owner"],
    [users.viewer, "viewer"],
  ];
  const workspaceId = await createWorkspace(ctx, roles);
  const owner = as(ctx, users.owner);
  const board = (
    await owner.post(`/api/v1/workspaces/${workspaceId}/boards`, { name: "Launch" })
  ).json<Board>();
  const task = (
    await owner.post(`/api/v1/boards/${board.id}/tasks`, {
      title: "Write release notes",
      description: "Include the 100% uptime claim",
    })
  ).json<Task>();
  return { users, workspaceId, board, task, owner };
}

describe("personal access tokens", () => {
  it("shows the token once; the list has only its prefix, never the secret", async () => {
    const { owner } = await fixture();
    const { token, info } = await createToken(owner, { name: "Laptop" });
    expect(token).toMatch(/^tpat_[A-Za-z0-9_-]{43}$/);
    expect(info).toMatchObject({
      name: "Laptop",
      scope: "write",
      workspaceId: null,
      revokedAt: null,
    });
    expect(token.startsWith(info.prefix)).toBe(true);

    const listed = (await owner.get("/api/v1/tokens")).json<{ items: PersonalAccessToken[] }>();
    expect(listed.items).toEqual([info]);
    expect(JSON.stringify(listed)).not.toContain(token);
    // Stored only as a hash.
    const { rows } = await ctx.database.pool.query("select token_hash from personal_access_tokens");
    expect(rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].token_hash).not.toContain(token);
  });

  it("expires after 90 days by default, or when asked, or never", async () => {
    const { owner } = await fixture();
    const days = (iso: string | null) =>
      iso ? Math.round((Date.parse(iso) - Date.now()) / 86_400_000) : null;
    expect(days((await createToken(owner)).info.expiresAt)).toBe(90);
    expect(days((await createToken(owner, { expiresInDays: 7 })).info.expiresAt)).toBe(7);
    expect((await createToken(owner, { expiresInDays: null })).info.expiresAt).toBeNull();
  });

  it("validates the request", async () => {
    const { owner } = await fixture();
    for (const body of [
      { name: "", scope: "read" },
      { name: "x", scope: "admin" },
      { name: "x", scope: "read", expiresInDays: 0 },
      { name: "x", scope: "read", expiresInDays: 366 },
      { name: "x", scope: "read", userId: "00000000-0000-4000-8000-000000000000" },
    ]) {
      expect((await owner.post("/api/v1/tokens", body)).statusCode).toBe(400);
    }
  });

  it("can only be limited to a workspace you belong to (404)", async () => {
    const { users, workspaceId } = await fixture();
    const outsider = as(ctx, users.outsider);
    const response = await outsider.post("/api/v1/tokens", {
      name: "x",
      scope: "read",
      workspaceId,
    });
    expect(response.statusCode).toBe(404);
  });

  it("allows at most 20 working tokens per user (409)", async () => {
    const { owner } = await fixture();
    for (let i = 0; i < 20; i++) await createToken(owner, { name: `t${i}` });
    expect(
      (await owner.post("/api/v1/tokens", { name: "one more", scope: "read" })).statusCode,
    ).toBe(409);
    // Revoking one makes room.
    const [first] = (await owner.get("/api/v1/tokens")).json<{ items: PersonalAccessToken[] }>()
      .items;
    await owner.delete(`/api/v1/tokens/${first!.id}`);
    expect(
      (await owner.post("/api/v1/tokens", { name: "one more", scope: "read" })).statusCode,
    ).toBe(201);
  });

  it("revoking stops the token at once; nobody else can revoke yours", async () => {
    const { users, owner } = await fixture();
    const { token, info } = await createToken(owner);
    await connect(token);
    expect((await as(ctx, users.outsider).delete(`/api/v1/tokens/${info.id}`)).statusCode).toBe(
      404,
    );
    expect((await owner.delete(`/api/v1/tokens/${info.id}`)).statusCode).toBe(204);
    await expect(connect(token)).rejects.toThrow();
    const [listed] = (await owner.get("/api/v1/tokens")).json<{ items: PersonalAccessToken[] }>()
      .items;
    expect(listed?.revokedAt).not.toBeNull();
  });

  it("needs a session to manage tokens (401)", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/tokens" })).statusCode).toBe(401);
  });
});

describe("MCP endpoint authentication", () => {
  async function post(headers: Record<string, string>) {
    return fetch(await url(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
  }

  it("refuses requests without a usable token (401, with WWW-Authenticate)", async () => {
    const { users, owner } = await fixture();
    const attempts: Array<Record<string, string>> = [
      {},
      { authorization: "Bearer not-a-token" },
      { authorization: "Bearer tpat_forgedforgedforgedforgedforgedforgedforged" },
      // The browser session doesn't count here: only tokens do.
      { "x-test-user-id": users.owner },
    ];
    for (const headers of attempts) {
      const response = await post(headers);
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain("Bearer");
    }
    // An expired token too.
    const { token, info } = await createToken(owner);
    await ctx.database.pool.query(
      "update personal_access_tokens set expires_at = now() - interval '1 second' where id = $1",
      [info.id],
    );
    expect((await post({ authorization: `Bearer ${token}` })).status).toBe(401);
  });

  it("refuses a browser page on another origin (403) and non-POST methods (405)", async () => {
    const { owner } = await fixture();
    const { token } = await createToken(owner);
    expect(
      (await post({ authorization: `Bearer ${token}`, origin: "https://evil.example" })).status,
    ).toBe(403);
    expect((await post({ authorization: `Bearer ${token}`, origin: TEST_APP_ORIGIN })).status).toBe(
      200,
    );
    expect((await fetch(await url(), { method: "GET" })).status).toBe(405);
  });

  it("stops working when the account is an expired demo", async () => {
    const { users, owner } = await fixture();
    const { token } = await createToken(owner);
    await ctx.database.pool.query(
      "update users set demo_expires_at = now() - interval '1 minute' where id = $1",
      [users.owner],
    );
    expect((await post({ authorization: `Bearer ${token}` })).status).toBe(401);
  });
});

describe("MCP tools", () => {
  it("offers the five tools", async () => {
    const { owner } = await fixture();
    const client = await connect((await createToken(owner)).token);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "create_task",
      "get_board",
      "list_boards",
      "move_task",
      "search_tasks",
    ]);
    expect(tools.find((t) => t.name === "get_board")?.annotations?.readOnlyHint).toBe(true);
  });

  it("list_boards and get_board show only what the owner can see", async () => {
    const { workspaceId, board, task, owner } = await fixture();
    const client = await connect((await createToken(owner)).token);
    expect((await call(client, "list_boards")).value).toEqual([
      {
        workspace: { id: workspaceId, name: expect.any(String), role: "owner" },
        boards: [{ id: board.id, name: "Launch" }],
      },
    ]);
    const got = (await call(client, "get_board", { boardId: board.id })).value as {
      columns: Record<string, Array<{ id: string }>>;
    };
    expect(got.columns.todo?.map((t) => t.id)).toEqual([task.id]);

    // Someone else's board looks exactly like a missing one.
    const other = await fixture();
    expect(await call(client, "get_board", { boardId: other.board.id })).toEqual({
      error: "Board not found",
    });
  });

  it("a token limited to one workspace sees nothing outside it", async () => {
    const { users, workspaceId, owner } = await fixture();
    // The same owner also owns a second workspace with a board.
    const second = await createWorkspace(ctx, [[users.owner, "owner"]]);
    const secondBoard = (
      await owner.post(`/api/v1/workspaces/${second}/boards`, { name: "Elsewhere" })
    ).json<Board>();
    await owner.post(`/api/v1/boards/${secondBoard.id}/tasks`, { title: "Write elsewhere" });

    const client = await connect((await createToken(owner, { workspaceId })).token);
    const listed = (await call(client, "list_boards")).value as Array<{
      workspace: { id: string };
    }>;
    expect(listed.map((w) => w.workspace.id)).toEqual([workspaceId]);
    expect(await call(client, "get_board", { boardId: secondBoard.id })).toEqual({
      error: "Board not found",
    });
    const found = (await call(client, "search_tasks", { query: "write" })).value as unknown[];
    expect(found).toHaveLength(1); // only "Write release notes", not "Write elsewhere"
  });

  it("search_tasks matches title or description, case-insensitively, and literally", async () => {
    const { board, task, owner } = await fixture();
    await owner.post(`/api/v1/boards/${board.id}/tasks`, { title: "Rotate 1000 keys" });
    const client = await connect((await createToken(owner)).token);
    const ids = async (query: string) =>
      (
        (await call(client, "search_tasks", { query })).value as Array<{ task: { id: string } }>
      ).map((r) => r.task.id);
    expect(await ids("RELEASE")).toEqual([task.id]);
    expect(await ids("uptime claim")).toEqual([task.id]);
    // "%" is a character to find, not a wildcard: "100%" doesn't match "1000".
    expect(await ids("100%")).toEqual([task.id]);
    expect(await ids("nothing like this")).toEqual([]);

    // Other people's tasks never match.
    const other = await fixture();
    expect(await ids("release")).not.toContain(other.task.id);
  });

  it("create_task and move_task need a write token, and the owner's role still applies", async () => {
    const { users, workspaceId, board, task, owner } = await fixture();
    const reader = await connect((await createToken(owner, { scope: "read" })).token);
    expect((await call(reader, "create_task", { boardId: board.id, title: "Nope" })).error).toMatch(
      /read-only/,
    );

    // A viewer's write token still can't write: the token can't exceed its owner's role.
    const viewer = as(ctx, users.viewer);
    const viewerClient = await connect((await createToken(viewer, { workspaceId })).token);
    expect(
      (await call(viewerClient, "create_task", { boardId: board.id, title: "Nope" })).error,
    ).toMatch(/permission/);

    const writer = await connect((await createToken(owner)).token);
    const created = (
      await call(writer, "create_task", {
        boardId: board.id,
        title: "Publish the post",
        priority: "high",
        dueDate: "2026-11-02",
      })
    ).value as { created: { id: string; title: string } };
    expect(created.created.title).toBe("Publish the post");

    // To the top of "done", then directly after another task.
    await call(writer, "move_task", {
      taskId: created.created.id,
      status: "done",
      position: "top",
    });
    await call(writer, "move_task", {
      taskId: task.id,
      status: "done",
      afterTaskId: created.created.id,
    });
    const board2 = (await call(writer, "get_board", { boardId: board.id })).value as {
      columns: { done: Array<{ id: string }> };
    };
    expect(board2.columns.done.map((t) => t.id)).toEqual([created.created.id, task.id]);
  });

  it("rejects invalid arguments before doing anything", async () => {
    const { board, owner } = await fixture();
    const client = await connect((await createToken(owner)).token);
    const result = await client.callTool({
      name: "create_task",
      arguments: { boardId: board.id, title: "" },
    });
    expect(result.isError).toBe(true);
    const { rows } = await ctx.database.pool.query(
      "select count(*)::int as n from tasks where title = ''",
    );
    expect(rows[0].n).toBe(0);
  });

  it("changes made through MCP are attributed to the token's owner in the activity log", async () => {
    const { users, board, owner } = await fixture();
    const client = await connect((await createToken(owner)).token);
    await call(client, "create_task", { boardId: board.id, title: "Via assistant" });
    const feed = (await owner.get(`/api/v1/boards/${board.id}/activity`)).json<{
      items: Array<{ kind: string; actorId: string; data: { title?: string } }>;
    }>();
    expect(feed.items[0]).toMatchObject({
      kind: "task.created",
      actorId: users.owner,
      data: { title: "Via assistant" },
    });
  });
});
