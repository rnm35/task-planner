import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createAuth } from "../src/auth";
import { captureEmailSender } from "../src/email";
import { PASSWORD, sameSite } from "./auth-helpers";
import { setupIntegration, testConfig } from "./helpers";

/*
 * Request limits, switched on (other test files run with them off). Each test uses its own
 * client addresses (TEST-NET ranges), because the API limiter's counts live in memory for the
 * lifetime of the app.
 */
const API_LIMIT = 5;
const ctx = setupIntegration({
  sessions: true,
  config: { RATE_LIMIT_ENABLED: true, API_RATE_LIMIT_PER_MINUTE: API_LIMIT },
});

function signInFrom(ip: string, email: string, headers: Record<string, string> = {}) {
  return ctx.app.inject({
    method: "POST",
    url: "/api/auth/sign-in/email",
    remoteAddress: ip,
    headers: { ...sameSite, ...headers },
    payload: { email, password: "not the password at all" },
  });
}

describe("auth endpoint limits (per IP, stored in Postgres)", () => {
  it("allows 10 sign-in attempts a minute from one address, then answers 429", async () => {
    // A different (unknown) address each time, so the per-account backoff isn't what stops it.
    for (let i = 0; i < 10; i++) {
      expect((await signInFrom("192.0.2.1", `user${i}@example.test`)).statusCode).toBe(401);
    }
    const limited = await signInFrom("192.0.2.1", "user10@example.test");
    expect(limited.statusCode).toBe(429);
    expect(Number(limited.headers["x-retry-after"])).toBeGreaterThan(0);

    // Another client is unaffected.
    expect((await signInFrom("192.0.2.2", "user0@example.test")).statusCode).toBe(401);
  });

  it("can't be dodged by sending a fake X-Forwarded-For (no proxy is trusted)", async () => {
    for (let i = 0; i < 10; i++) {
      await signInFrom("192.0.2.3", `user${i}@example.test`, { "x-forwarded-for": `10.0.0.${i}` });
    }
    const limited = await signInFrom("192.0.2.3", "user10@example.test", {
      "x-forwarded-for": "10.0.0.99",
    });
    expect(limited.statusCode).toBe(429);
  });

  it("limits sign-ups to 5 per 10 minutes per address", async () => {
    const signUp = (i: number) =>
      ctx.app.inject({
        method: "POST",
        url: "/api/auth/sign-up/email",
        remoteAddress: "192.0.2.4",
        headers: sameSite,
        payload: { name: "Ada", email: `new${i}@example.test`, password: PASSWORD },
      });
    for (let i = 0; i < 5; i++) expect((await signUp(i)).statusCode).toBe(200);
    expect((await signUp(5)).statusCode).toBe(429);
  });
});

describe("demo limit", () => {
  it("allows 10 demo accounts an hour per address", async () => {
    const startDemo = () =>
      ctx.app.inject({
        method: "POST",
        url: "/api/auth/demo/start",
        remoteAddress: "192.0.2.5",
        headers: sameSite,
      });
    for (let i = 0; i < 10; i++) expect((await startDemo()).statusCode).toBe(200);
    expect((await startDemo()).statusCode).toBe(429);
  });
});

describe("API limit (per IP, in memory)", () => {
  const meFrom = (ip: string) =>
    ctx.app.inject({ method: "GET", url: "/api/v1/me", remoteAddress: ip });

  it("answers 429 RATE_LIMITED in the standard error shape once the limit is reached", async () => {
    for (let i = 0; i < API_LIMIT; i++) {
      // Unauthenticated: counted before the session lookup, so floods don't reach the DB.
      expect((await meFrom("198.51.100.1")).statusCode).toBe(401);
    }
    const limited = await meFrom("198.51.100.1");
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toEqual({
      error: { code: "RATE_LIMITED", message: expect.stringContaining("Too many requests") },
    });
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);

    expect((await meFrom("198.51.100.2")).statusCode).toBe(401);
  });

  it("doesn't apply to health checks", async () => {
    for (let i = 0; i < API_LIMIT + 2; i++) {
      const response = await ctx.app.inject({
        method: "GET",
        url: "/healthz",
        remoteAddress: "198.51.100.3",
      });
      expect(response.statusCode).toBe(200);
    }
  });
});

describe("behind a trusted proxy", () => {
  it("limits by the client address the proxy reports", async () => {
    const config = testConfig({
      RATE_LIMIT_ENABLED: true,
      API_RATE_LIMIT_PER_MINUTE: 2,
      TRUST_PROXY: ["127.0.0.1"],
    });
    const auth = createAuth(ctx.database.db, config, captureEmailSender());
    const app = await buildApp({ config, db: ctx.database.db, pool: ctx.database.pool, auth });
    try {
      const viaProxy = (client: string) =>
        app.inject({
          method: "GET",
          url: "/api/v1/me",
          remoteAddress: "127.0.0.1",
          headers: { "x-forwarded-for": client },
        });
      expect((await viaProxy("203.0.113.1")).statusCode).toBe(401);
      expect((await viaProxy("203.0.113.1")).statusCode).toBe(401);
      expect((await viaProxy("203.0.113.1")).statusCode).toBe(429);
      // A different client behind the same proxy has its own count.
      expect((await viaProxy("203.0.113.2")).statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});
