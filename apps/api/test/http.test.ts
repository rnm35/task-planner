import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createAuth } from "../src/auth";
import { createDatabase } from "../src/db/client";
import { captureEmailSender } from "../src/email";
import { ownerWithBoard, setupIntegration, testConfig } from "./helpers";

const ctx = setupIntegration();

describe("health probes", () => {
  it("/healthz and /readyz report ok when the database is up", async () => {
    expect((await ctx.app.inject("/healthz")).json()).toEqual({ status: "ok" });
    expect((await ctx.app.inject("/readyz")).json()).toEqual({ status: "ok" });
  });

  it("/readyz returns 503 when the database is unreachable, /healthz stays 200", async () => {
    const unreachable = createDatabase("postgres://nobody:nothing@127.0.0.1:1/none", {
      connectionTimeoutMillis: 1_000,
    });
    const config = testConfig({ CORS_ORIGINS: [] });
    const app = await buildApp({
      config,
      db: unreachable.db,
      pool: unreachable.pool,
      auth: createAuth(unreachable.db, config, captureEmailSender()),
      resolveActor: async () => null,
    });
    try {
      const ready = await app.inject("/readyz");
      expect(ready.statusCode).toBe(503);
      expect(ready.json().error.code).toBe("SERVICE_UNAVAILABLE");
      expect((await app.inject("/healthz")).statusCode).toBe(200);
    } finally {
      await app.close();
      await unreachable.pool.end();
    }
  });
});

describe("request IDs", () => {
  it("generates one per request and returns it in x-request-id", async () => {
    const a = await ctx.app.inject("/healthz");
    const b = await ctx.app.inject("/healthz");
    expect(a.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.headers["x-request-id"]).not.toBe(b.headers["x-request-id"]);
  });

  it("propagates a well-formed incoming ID and replaces a malformed one", async () => {
    const kept = await ctx.app.inject({
      url: "/healthz",
      headers: { "x-request-id": "edge-123.abc" },
    });
    expect(kept.headers["x-request-id"]).toBe("edge-123.abc");
    const replaced = await ctx.app.inject({
      url: "/healthz",
      headers: { "x-request-id": "bad id\n" },
    });
    expect(replaced.headers["x-request-id"]).not.toBe("bad id\n");
  });

  it("is present on error responses too", async () => {
    const res = await ctx.app.inject("/api/v1/me");
    expect(res.statusCode).toBe(401);
    expect(res.headers["x-request-id"]).toBeTruthy();
  });
});

describe("request limits", () => {
  it("rejects bodies over the size limit with 413", async () => {
    const { workspaceId, userId } = await ownerWithBoard(ctx);
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/boards`,
      headers: { "x-test-user-id": userId, "content-type": "application/json" },
      payload: JSON.stringify({ name: "x".repeat(70 * 1024) }),
    });
    expect(res.statusCode).toBe(413);
    expect(res.json().error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("rejects unsupported content types with 415", async () => {
    const { workspaceId, userId } = await ownerWithBoard(ctx);
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/boards`,
      headers: { "x-test-user-id": userId, "content-type": "application/x-www-form-urlencoded" },
      payload: "name=x",
    });
    expect(res.statusCode).toBe(415);
    expect(res.json().error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
  });
});

describe("CORS", () => {
  it("allows only configured origins", async () => {
    const allowed = await ctx.app.inject({
      method: "OPTIONS",
      url: "/api/v1/me",
      headers: { origin: "http://allowed.test", "access-control-request-method": "PATCH" },
    });
    expect(allowed.headers["access-control-allow-origin"]).toBe("http://allowed.test");
    expect(allowed.headers["access-control-allow-methods"]).toContain("PATCH");

    const denied = await ctx.app.inject({
      url: "/healthz",
      headers: { origin: "http://evil.test" },
    });
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("OpenAPI", () => {
  it("serves interactive docs and a spec generated from the Zod schemas", async () => {
    expect((await ctx.app.inject("/api/docs/")).statusCode).toBe(200);

    const res = await ctx.app.inject("/api/docs/openapi.json");
    expect(res.statusCode).toBe(200);
    const spec = res.json();
    expect(spec.openapi).toMatch(/^3\./);
    expect(Object.keys(spec.paths).sort()).toEqual([
      "/api/v1/boards/{boardId}",
      "/api/v1/boards/{boardId}/activity",
      "/api/v1/boards/{boardId}/tasks",
      "/api/v1/boards/{boardId}/tasks/draft",
      "/api/v1/comments/{commentId}",
      "/api/v1/features",
      "/api/v1/invites/accept",
      "/api/v1/invites/preview",
      "/api/v1/me",
      "/api/v1/tasks/{taskId}",
      "/api/v1/tasks/{taskId}/comments",
      "/api/v1/tasks/{taskId}/move",
      "/api/v1/tokens",
      "/api/v1/tokens/{tokenId}",
      "/api/v1/workspaces",
      "/api/v1/workspaces/{workspaceId}",
      "/api/v1/workspaces/{workspaceId}/boards",
      "/api/v1/workspaces/{workspaceId}/invites",
      "/api/v1/workspaces/{workspaceId}/invites/{inviteId}",
      "/api/v1/workspaces/{workspaceId}/members",
      "/api/v1/workspaces/{workspaceId}/members/{userId}",
      "/api/v1/workspaces/{workspaceId}/tasks",
      "/healthz",
      "/readyz",
    ]);
    // Named schemas become reusable components.
    expect(Object.keys(spec.components.schemas)).toEqual(
      expect.arrayContaining(["Board", "Task", "ErrorResponse", "Me"]),
    );
    expect(spec.paths["/api/v1/tasks/{taskId}"].delete.responses["204"]).toEqual({
      description: "No content",
    });
    const patchTask = spec.paths["/api/v1/tasks/{taskId}"].patch;
    expect(patchTask.requestBody.content["application/json"].schema.properties.status.enum).toEqual(
      ["todo", "inprogress", "done"],
    );
  });
});
