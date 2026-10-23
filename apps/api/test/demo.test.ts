import type { Board, MeResponse, Task } from "@taskplanner/shared";
import { toIsoDate } from "@taskplanner/shared";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { DEMO_EMAIL_DOMAIN, DEMO_MAX_ACTIVE } from "../src/auth/demo";
import { cleanup } from "../src/db/cleanup";
import { boards, emailSendLog, signInThrottles, users, workspaces } from "../src/db/schema";
import { emailsSettled } from "../src/email";
import { authHelpers, PASSWORD, SESSION_COOKIE, sameSite, sessionCookie } from "./auth-helpers";
import { setupIntegration } from "./helpers";

/* "Try the demo": a throwaway account per visitor (src/auth/demo.ts). */
const ctx = setupIntegration({ sessions: true });
const { post, signIn, signUp, me, newUser } = authHelpers(ctx);

async function startDemo() {
  const response = await post("/api/auth/demo/start");
  expect(response.statusCode).toBe(200);
  return { response, cookie: sessionCookie(response) };
}

function get(url: string, cookie: string) {
  return ctx.app.inject({ method: "GET", url, headers: { cookie } });
}

async function boardsOf(cookie: string) {
  const profile = (await me(cookie)).json<MeResponse>();
  const workspaceId = profile.workspaces[0]?.id;
  const response = await get(`/api/v1/workspaces/${workspaceId}/boards`, cookie);
  return response.json<{ items: Board[] }>().items;
}

describe("starting a demo", () => {
  it("signs the visitor in to a new account with the sample boards", async () => {
    const { response, cookie } = await startDemo();

    // A browser-session cookie: no Max-Age or Expires, so it goes when the browser closes.
    const cookieSet = response.cookies.find((c) => c.name === SESSION_COOKIE);
    expect(cookieSet?.maxAge).toBeUndefined();
    expect(cookieSet?.expires).toBeUndefined();
    expect(cookieSet?.httpOnly).toBe(true);

    const profile = (await me(cookie)).json<MeResponse>();
    expect(profile.user.email.endsWith(`@${DEMO_EMAIL_DOMAIN}`)).toBe(true);
    const hoursLeft = (Date.parse(profile.user.demoExpiresAt ?? "") - Date.now()) / 3_600_000;
    expect(hoursLeft).toBeGreaterThan(23.9);
    expect(hoursLeft).toBeLessThanOrEqual(24);
    expect(profile.workspaces).toEqual([
      expect.objectContaining({ name: "Demo visitor's workspace", role: "owner" }),
    ]);

    const demoBoards = await boardsOf(cookie);
    expect(demoBoards.map((b) => b.name).sort()).toEqual([
      "API Building Dashboard",
      "Web Development Board",
    ]);
  });

  it("dates the sample tasks from today, keeping their spacing", async () => {
    const { cookie } = await startDemo();
    const [first] = (await boardsOf(cookie)).filter((b) => b.name === "Web Development Board");
    const tasks = (await get(`/api/v1/boards/${first?.id}/tasks`, cookie)).json<{
      items: Task[];
    }>().items;
    expect(tasks).toHaveLength(10);
    const due = tasks.map((t) => t.dueDate).sort();
    expect(due[0]).toBe(toIsoDate(new Date()));
    // The original dates were 10 consecutive days (15th to 24th May 2024).
    expect(new Set(due).size).toBe(10);
  });

  it("gives each visitor their own account; one can't see another's boards", async () => {
    const first = await startDemo();
    const second = await startDemo();
    const firstMe = (await me(first.cookie)).json<MeResponse>();
    const secondMe = (await me(second.cookie)).json<MeResponse>();
    expect(firstMe.user.id).not.toBe(secondMe.user.id);

    const [board] = await boardsOf(first.cookie);
    expect((await get(`/api/v1/boards/${board?.id}`, second.cookie)).statusCode).toBe(404);
  });

  it("refuses a request from another site (CSRF origin check)", async () => {
    const response = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/demo/start",
      headers: { origin: "https://evil.example" },
    });
    expect(response.statusCode).toBe(403);
    expect(response.cookies.find((c) => c.name === SESSION_COOKIE)).toBeUndefined();
  });

  it("is refused when the maximum number of live demo accounts exist", async () => {
    await ctx.database.db.execute(sql`
      insert into users (email, display_name, email_verified, demo_expires_at)
      select 'filler-' || g || '@${sql.raw(DEMO_EMAIL_DOMAIN)}', 'Filler', true,
             now() + interval '1 day'
      from generate_series(1, ${DEMO_MAX_ACTIVE}) g`);
    const response = await post("/api/auth/demo/start");
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ code: "DEMO_BUSY" });
  });
});

describe("what a demo account can't do", () => {
  it("can't be signed in to with a password, and gets no reset email", async () => {
    const { cookie } = await startDemo();
    const { user } = (await me(cookie)).json<MeResponse>();
    expect((await signIn(user.email, PASSWORD)).statusCode).toBe(401);

    await post("/api/auth/request-password-reset", { email: user.email, redirectTo: "/reset" });
    await emailsSettled();
    expect(ctx.emails).toEqual([]);
  });

  it("can't change sign-in settings (password, MFA)", async () => {
    const { cookie } = await startDemo();
    for (const [url, body] of [
      ["/api/auth/change-password", { currentPassword: PASSWORD, newPassword: `${PASSWORD}!` }],
      ["/api/auth/two-factor/enable", { password: PASSWORD }],
    ] as const) {
      const response = await post(url, body, cookie);
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ code: "DEMO_ACCOUNT" });
    }
  });

  it("the demo domain can't be used to sign up", async () => {
    const response = await signUp({
      name: "Mallory",
      email: `someone@${DEMO_EMAIL_DOMAIN}`,
      password: PASSWORD,
    });
    expect(response.statusCode).toBe(400);
  });

  it("a demo account can't set its own expiry through update-user", async () => {
    const { cookie } = await startDemo();
    await post("/api/auth/update-user", { demoExpiresAt: "2099-01-01T00:00:00Z" }, cookie);
    const { user } = (await me(cookie)).json<MeResponse>();
    expect(Date.parse(user.demoExpiresAt ?? "")).toBeLessThan(Date.now() + 25 * 3_600_000);
  });
});

describe("expiry and cleanup", () => {
  async function expireAllDemos() {
    await ctx.database.db
      .update(users)
      .set({ demoExpiresAt: sql`now() - interval '1 minute'` })
      .where(sql`${users.demoExpiresAt} is not null`);
  }

  it("an expired demo session stops working before cleanup runs", async () => {
    const { cookie } = await startDemo();
    await expireAllDemos();
    expect((await me(cookie)).statusCode).toBe(401);
  });

  it("deletes expired demo accounts and their workspaces, and leaves real ones alone", async () => {
    const real = await newUser("ada@example.test");
    const realBoard = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${(await me(real)).json<MeResponse>().workspaces[0]?.id}/boards`,
      headers: { ...sameSite, cookie: real },
      payload: { name: "Real board" },
    });
    expect(realBoard.statusCode).toBe(201);

    await startDemo();
    await expireAllDemos();
    const result = await cleanup(ctx.database.db);
    expect(result).toMatchObject({ users: 1, workspaces: 1 });

    expect(await ctx.database.db.select({ email: users.email }).from(users)).toEqual([
      { email: "ada@example.test" },
    ]);
    expect(await ctx.database.db.select({ name: workspaces.name }).from(workspaces)).toEqual([
      { name: "Ada's workspace" },
    ]);
    expect(await ctx.database.db.select({ name: boards.name }).from(boards)).toEqual([
      { name: "Real board" },
    ]);
    expect((await me(real)).statusCode).toBe(200);
  });

  it("starting a demo also clears out expired ones", async () => {
    await startDemo();
    await expireAllDemos();
    await startDemo();
    const rows = await ctx.database.db
      .select({ id: users.id })
      .from(users)
      .where(sql`${users.demoExpiresAt} is not null`);
    expect(rows).toHaveLength(1);
  });

  it("prunes abuse-limit rows older than a day, but not a pause still in force", async () => {
    await ctx.database.db.insert(signInThrottles).values([
      { email: "old@example.test", failures: 3, updatedAt: sql`now() - interval '2 days'` },
      { email: "new@example.test", failures: 3 },
      {
        email: "paused@example.test",
        failures: 20,
        updatedAt: sql`now() - interval '2 days'`,
        lockedUntil: sql`now() + interval '5 minutes'`,
      },
    ]);
    await ctx.database.db.insert(emailSendLog).values([
      {
        recipient: "old@example.test",
        kind: "verify-email",
        lastSentAt: sql`now() - interval '2 days'`,
      },
      { recipient: "new@example.test", kind: "verify-email" },
    ]);
    expect(await cleanup(ctx.database.db)).toMatchObject({ throttles: 1, emails: 1 });
    const left = await ctx.database.db
      .select({ email: signInThrottles.email })
      .from(signInThrottles);
    expect(left.map((r) => r.email).sort()).toEqual(["new@example.test", "paused@example.test"]);
    expect(
      await ctx.database.db
        .select()
        .from(emailSendLog)
        .where(eq(emailSendLog.recipient, "old@example.test")),
    ).toEqual([]);
  });
});

describe("sample data", () => {
  it("assigns the in-progress sample tasks to the visitor", async () => {
    const { cookie } = await startDemo();
    const { user } = (await me(cookie)).json<MeResponse>();
    const [board] = await boardsOf(cookie);
    const items = (await get(`/api/v1/boards/${board?.id}/tasks`, cookie)).json<{
      items: Task[];
    }>().items;
    for (const task of items) {
      expect(task.assigneeId).toBe(task.status === "inprogress" ? user.id : null);
    }
    expect(items.some((task) => task.assigneeId === user.id)).toBe(true);
  });
});
