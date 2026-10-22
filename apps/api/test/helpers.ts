import type { WorkspaceRole } from "@taskplanner/shared";
import { sql } from "drizzle-orm";
import { afterAll, beforeEach, inject } from "vitest";
import { buildApp, type App } from "../src/app";
import { createDatabase, type Database } from "../src/db/client";
import { memberships, users, workspaces } from "../src/db/schema";
import type { ActorResolver } from "../src/http/actor";

/**
 * Tests act as a user by sending `x-test-user-id`. This resolver exists only in tests; the real
 * app uses singleUserResolver (and will read a session once auth exists). Everything below the
 * resolver (routes, services, SQL) is the production code path.
 */
export const TEST_USER_HEADER = "x-test-user-id";
const testResolver: ActorResolver = async (request) => {
  const userId = request.headers[TEST_USER_HEADER];
  return typeof userId === "string" ? { userId } : null;
};

export interface TestContext {
  app: App;
  database: Database;
}

/** One app + pool per test file; every table is emptied before each test. */
export function setupIntegration(): TestContext {
  const context = {} as TestContext;
  let initialised: Promise<void> | undefined;

  beforeEach(async () => {
    initialised ??= (async () => {
      context.database = createDatabase(inject("databaseUrl"), { max: 4 });
      context.app = await buildApp({
        config: { NODE_ENV: "test", LOG_LEVEL: "silent", CORS_ORIGINS: ["http://allowed.test"] },
        db: context.database.db,
        resolveActor: testResolver,
      });
      await context.app.ready();
    })();
    await initialised;
    await context.database.db.execute(
      sql`truncate table tasks, boards, memberships, workspaces, users restart identity cascade`,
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
