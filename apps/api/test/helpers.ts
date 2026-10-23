import type { WorkspaceRole } from "@taskplanner/shared";
import { sql } from "drizzle-orm";
import { afterAll, beforeEach, inject } from "vitest";
import { buildApp, type App, type AppOptions } from "../src/app";
import type { AiProvider } from "../src/ai/provider";
import { createAuth, type Auth } from "../src/auth";
import { createDatabase, type Database } from "../src/db/client";
import { captureEmailSender, emailsSettled, type EmailMessage } from "../src/email";
import { memberships, users, workspaces } from "../src/db/schema";
import type { ActorResolver } from "../src/http/actor";

/**
 * Most tests act as a user by sending `x-test-user-id`, so authorisation tests don't pay for an
 * Argon2 hash per user. This resolver exists only in tests; everything below it (routes,
 * services, SQL) is the production code path. Tests of authentication itself use real session
 * cookies via `setupIntegration({ sessions: true })` (see auth.test.ts).
 */
export const TEST_USER_HEADER = "x-test-user-id";
const testResolver: ActorResolver = async (request) => {
  const userId = request.headers[TEST_USER_HEADER];
  return typeof userId === "string" ? { userId } : null;
};

export const TEST_APP_ORIGIN = "http://app.test";
export function testConfig(overrides: Partial<AppOptions["config"]> = {}): AppOptions["config"] {
  return {
    NODE_ENV: "test" as const,
    LOG_LEVEL: "silent" as const,
    CORS_ORIGINS: ["http://allowed.test"],
    AUTH_SECRET: "test-secret-test-secret-test-secret-0123",
    APP_ORIGIN: TEST_APP_ORIGIN,
    // Tests make many requests from one address; rate-limit.test.ts turns the limits back on.
    RATE_LIMIT_ENABLED: false,
    API_RATE_LIMIT_PER_MINUTE: 300,
    TRUST_PROXY: false,
    ANTHROPIC_API_KEY: undefined,
    AI_MODEL: "claude-opus-5-5",
    AI_DAILY_TOKENS_PER_USER: 100_000,
    AI_DAILY_REQUESTS_PER_USER: 100,
    AI_DAILY_TOKENS_TOTAL: 2_000_000,
    ...overrides,
  };
}

export interface TestContext {
  app: App;
  auth: Auth;
  database: Database;
  /** Every email the app "sent" during the current test (newest last). */
  emails: EmailMessage[];
}

/** One app + pool per test file; every table and the email outbox are emptied before each test. */
export function setupIntegration(
  options: {
    sessions?: boolean;
    config?: Partial<AppOptions["config"]>;
    /** An AI provider (tests pass a fake); none means AI features are off. */
    ai?: AiProvider;
  } = {},
): TestContext {
  const context = {} as TestContext;
  const outbox = captureEmailSender();
  context.emails = outbox.sent;
  let initialised: Promise<void> | undefined;

  beforeEach(async () => {
    // Let the previous test's background emails finish before emptying the tables they touch.
    await emailsSettled();
    outbox.sent.length = 0;
    initialised ??= (async () => {
      // Enough connections for tests that hold locks while several requests wait on them.
      context.database = createDatabase(inject("databaseUrl"), { max: 8 });
      const config = testConfig(options.config);
      context.auth = createAuth(context.database.db, config, outbox);
      context.app = await buildApp({
        config,
        db: context.database.db,
        pool: context.database.pool,
        ai: options.ai ?? null,
        auth: context.auth,
        ...(options.sessions ? {} : { resolveActor: testResolver }),
      });
      await context.app.ready();
    })();
    await initialised;
    await context.database.db.execute(
      sql`truncate table ai_usage, board_activity, task_comments, tasks, boards, invites, memberships, workspaces, sessions, accounts, verifications, two_factors, users, rate_limits, sign_in_throttles, email_send_log, board_presence restart identity cascade`,
    );
  });

  afterAll(async () => {
    await context.app?.close();
    await context.database?.pool.end();
  });

  return context;
}

let userCounter = 0;

export async function createUser(ctx: TestContext, name = "user"): Promise<string> {
  userCounter += 1;
  const [user] = await ctx.database.db
    .insert(users)
    .values({ email: `${name}${userCounter}@example.test`, displayName: name })
    .returning({ id: users.id });
  return user!.id;
}

export async function createWorkspace(
  ctx: TestContext,
  members: Array<[userId: string, role: WorkspaceRole]>,
  name = "Workspace",
): Promise<string> {
  const [workspace] = await ctx.database.db
    .insert(workspaces)
    .values({ name })
    .returning({ id: workspaces.id });
  if (members.length > 0) {
    await ctx.database.db
      .insert(memberships)
      .values(members.map(([userId, role]) => ({ workspaceId: workspace!.id, userId, role })));
  }
  return workspace!.id;
}

/** Sends a request as `userId` (or unauthenticated when null). */
export function as(ctx: TestContext, userId: string | null) {
  const headers = userId ? { [TEST_USER_HEADER]: userId } : {};
  return {
    get: (url: string) => ctx.app.inject({ method: "GET", url, headers }),
    delete: (url: string) => ctx.app.inject({ method: "DELETE", url, headers }),
    post: (url: string, payload?: unknown) =>
      ctx.app.inject({ method: "POST", url, headers, payload: payload as object }),
    patch: (url: string, payload?: unknown) =>
      ctx.app.inject({ method: "PATCH", url, headers, payload: payload as object }),
  };
}

/** A user who owns a workspace with one board; the common starting point for tests. */
export async function ownerWithBoard(ctx: TestContext) {
  const userId = await createUser(ctx, "owner");
  const workspaceId = await createWorkspace(ctx, [[userId, "owner"]]);
  const response = await as(ctx, userId).post(`/api/v1/workspaces/${workspaceId}/boards`, {
    name: "Board",
  });
  const board = response.json<{ id: string }>();
  return { userId, workspaceId, boardId: board.id, api: as(ctx, userId) };
}

/**
 * Waits until `count` database sessions are blocked waiting for a lock (or fails after 10 s).
 * Race tests hold a row lock from a separate connection, start the competing requests, wait here
 * until they are all queued behind it, then release: the interleaving is forced, not hoped for.
 */
export async function waitForLockWaiters(ctx: TestContext, count: number) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const { rows } = await ctx.database.pool.query<{ waiting: number }>(
      "select count(*)::int as waiting from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()",
    );
    if ((rows[0]?.waiting ?? 0) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for ${count} lock waiters`);
}
