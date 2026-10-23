import type { MeResponse } from "@taskplanner/shared";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createAuth } from "../src/auth";
import { accounts, boards, sessions, users } from "../src/db/schema";
import { seed } from "../src/db/seed";
import { captureEmailSender } from "../src/email";
import {
  authHelpers,
  linkIn,
  PASSWORD,
  sameSite,
  SESSION_COOKIE,
  sessionCookie,
} from "./auth-helpers";
import { setupIntegration, testConfig } from "./helpers";

/*
 * Authentication end to end, with real session cookies: Better Auth's endpoints under /api/auth,
 * our session lookup for /api/v1, and the CSRF origin check. Nothing here uses the test-only
 * header resolver.
 */
const ctx = setupIntegration({ sessions: true });
const { signUp, signIn, newUser, me, lastEmailTo, followLink } = authHelpers(ctx);

describe("sign-up", () => {
  it("creates the user and workspace; the verification link sets a session cookie with safe attributes", async () => {
    const response = await signUp({ name: "Ada", email: "ada@example.test", password: PASSWORD });
    expect(response.statusCode).toBe(200);
    // No session until the email address is confirmed.
    expect(response.cookies.find((c) => c.name === SESSION_COOKIE)).toBeUndefined();

    const verified = await followLink(linkIn(await lastEmailTo("ada@example.test")));
    const cookie = verified.cookies.find((c) => c.name === SESSION_COOKIE);
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/" });
    expect(cookie?.maxAge).toBe(60 * 60 * 24 * 7);

    const body = (await me(sessionCookie(verified))).json<MeResponse>();
    expect(body.user).toMatchObject({ email: "ada@example.test", displayName: "Ada" });
    expect(body.workspaces).toEqual([
      { id: expect.any(String), name: "Ada's workspace", role: "owner" },
    ]);
  });

  it("stores only an Argon2id hash of the password", async () => {
    await newUser();
    const [account] = await ctx.database.db.select().from(accounts);
    expect(account?.providerId).toBe("credential");
    expect(account?.password).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(account?.password).not.toContain(PASSWORD);
  });

  it("normalises email case and never creates a second account for the same address", async () => {
    await newUser("Ada@Example.TEST");
    const duplicate = await signUp({
      name: "Imposter",
      email: "ada@example.test",
      password: "a different password",
    });
    // Looks exactly like a successful new sign-up (see the enumeration test in email.test.ts)...
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.cookies.find((c) => c.name === SESSION_COOKIE)).toBeUndefined();
    // ...but nothing was created and the original password still works.
    const rows = await ctx.database.db.select({ email: users.email }).from(users);
    expect(rows).toEqual([{ email: "ada@example.test" }]);
    expect((await signIn("ada@example.test", PASSWORD)).statusCode).toBe(200);
  });

  it.each([
    [{ name: "Ada", email: "ada@example.test", password: "short" }, "password too short"],
    [{ name: "Ada", email: "ada@example.test", password: "x".repeat(129) }, "password too long"],
    [{ name: "   ", email: "ada@example.test", password: PASSWORD }, "blank name"],
    [{ name: "Ada", email: "not-an-email", password: PASSWORD }, "invalid email"],
  ])("rejects %j (%s) without creating anything", async (body) => {
    const response = await signUp(body);
    expect(response.statusCode).toBe(400);
    expect(await ctx.database.db.select().from(users)).toEqual([]);
  });
});

describe("sign-in", () => {
  it("accepts the right password (any email case) and sets a new session cookie", async () => {
    await newUser();
    const response = await signIn("ADA@example.test", PASSWORD);
    expect(response.statusCode).toBe(200);
    expect((await me(sessionCookie(response))).statusCode).toBe(200);
  });

  it("gives the same answer for a wrong password and an unknown email (no account enumeration)", async () => {
    await newUser();
    const wrongPassword = await signIn("ada@example.test", "wrong password entirely");
    const unknownEmail = await signIn("nobody@example.test", PASSWORD);
    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownEmail.statusCode).toBe(401);
    expect(wrongPassword.json()).toEqual(unknownEmail.json());
    expect(wrongPassword.cookies.find((c) => c.name === SESSION_COOKIE)).toBeUndefined();
  });

  it("works for the seeded demo user", async () => {
    await seed(ctx.database.db, { email: "demo@taskplanner.local", password: PASSWORD });
    const response = await signIn("demo@taskplanner.local", PASSWORD);
    expect(response.statusCode).toBe(200);
    const body = (await me(sessionCookie(response))).json<MeResponse>();
    expect(body.workspaces.map((w) => w.name)).toEqual(["Demo workspace"]);
  });
});

describe("sessions", () => {
  it("rejects requests without a cookie or with a forged one", async () => {
    const cookie = await newUser();
    expect((await me()).statusCode).toBe(401);
    // Same token, tampered signature: rejected by the HMAC check before any lookup.
    const forged = `${cookie.slice(0, -4)}AAAA`;
    expect((await me(forged)).statusCode).toBe(401);
    // A made-up token.
    expect((await me(`${SESSION_COOKIE}=made-up-token.c2lnbmF0dXJl`)).statusCode).toBe(401);
  });

  it("stops accepting a session once it has expired in the database", async () => {
    const cookie = await newUser();
    await ctx.database.db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) });
    expect((await me(cookie)).statusCode).toBe(401);
  });

  it("sign-out deletes the session, so the old cookie stops working", async () => {
    const cookie = await newUser();
    const response = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/sign-out",
      headers: { cookie, ...sameSite },
    });
    expect(response.statusCode).toBe(200);
    expect(await ctx.database.db.select().from(sessions)).toEqual([]);
    expect((await me(cookie)).statusCode).toBe(401);
  });

  it("'sign out everywhere' revokes every session of the user, and only theirs", async () => {
    const laptop = await newUser("ada@example.test");
    const phone = sessionCookie(await signIn("ada@example.test", PASSWORD));
    const otherUser = await newUser("grace@example.test", "Grace");

    const response = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/revoke-sessions",
      headers: { cookie: laptop, ...sameSite },
    });
    expect(response.statusCode).toBe(200);
    expect((await me(laptop)).statusCode).toBe(401);
    expect((await me(phone)).statusCode).toBe(401);
    expect((await me(otherUser)).statusCode).toBe(200);
  });

  it("scopes data by the session's user (another user's board is a 404)", async () => {
    const ada = await newUser("ada@example.test");
    const grace = await newUser("grace@example.test", "Grace");
    const workspaceId = (await me(ada)).json<MeResponse>().workspaces[0]!.id;
    const created = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/boards`,
      headers: { cookie: ada, ...sameSite },
      payload: { name: "Ada's board" },
    });
    expect(created.statusCode).toBe(201);
    const boardId = created.json<{ id: string }>().id;
    const asGrace = await ctx.app.inject({
      url: `/api/v1/boards/${boardId}`,
      headers: { cookie: grace },
    });
    expect(asGrace.statusCode).toBe(404);
  });
});

describe("CSRF", () => {
  async function createBoard(headers: Record<string, string>) {
    const cookie = await newUser();
    const workspaceId = (await me(cookie)).json<MeResponse>().workspaces[0]!.id;
    return ctx.app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/boards`,
      headers: { cookie, ...headers },
      payload: { name: "From somewhere" },
    });
  }

  it("blocks a cookie-authenticated write from another site, before it touches data", async () => {
    const response = await createBoard({ origin: "https://evil.example" });
    expect(response.statusCode).toBe(403);
    expect(response.json().error).toEqual({
      code: "FORBIDDEN",
      message: "Cross-site request blocked",
    });
    expect(await ctx.database.db.select().from(boards)).toEqual([]);
  });

  it("blocks writes that carry cookies but no Origin or Referer", async () => {
    expect((await createBoard({})).statusCode).toBe(403);
  });

  it("allows the same write from the app's own origin", async () => {
    expect((await createBoard(sameSite)).statusCode).toBe(201);
  });

  it("does not block reads", async () => {
    const cookie = await newUser();
    const response = await ctx.app.inject({
      url: "/api/v1/me",
      headers: { cookie, origin: "https://evil.example" },
    });
    expect(response.statusCode).toBe(200);
  });

  it("also protects Better Auth's own endpoints (e.g. a forced sign-out)", async () => {
    const cookie = await newUser();
    const response = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/sign-out",
      headers: { cookie, origin: "https://evil.example" },
    });
    expect(response.statusCode).toBe(403);
    expect((await me(cookie)).statusCode).toBe(200);
  });

  it("blocks a cross-site sign-in even without cookies (login CSRF)", async () => {
    await newUser();
    for (const headers of [{ origin: "https://evil.example" }, {}]) {
      const response = await ctx.app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        headers,
        payload: { email: "ada@example.test", password: PASSWORD },
      });
      expect(response.statusCode).toBe(403);
      expect(response.cookies.find((c) => c.name === SESSION_COOKIE)).toBeUndefined();
    }
  });

  it("rejects form-encoded bodies (HTML forms can't send JSON)", async () => {
    const cookie = await newUser();
    const workspaceId = (await me(cookie)).json<MeResponse>().workspaces[0]!.id;
    const response = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/boards`,
      headers: { cookie, ...sameSite, "content-type": "application/x-www-form-urlencoded" },
      payload: "name=Sneaky",
    });
    expect(response.statusCode).toBe(415);
  });
});

describe("production cookies", () => {
  it("are Secure and use the __Secure- prefix", async () => {
    const auth = createAuth(
      ctx.database.db,
      testConfig({ NODE_ENV: "production", APP_ORIGIN: "https://app.test" }),
      captureEmailSender(),
    );
    const call = (path: string, body: object) =>
      auth.handler(
        new Request(`https://app.test/api/auth${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: "https://app.test" },
          body: JSON.stringify(body),
        }),
      );
    const credentials = { email: "ada@example.test", password: PASSWORD };
    expect((await call("/sign-up/email", { name: "Ada", ...credentials })).status).toBe(200);
    // Skip the inbox: mark the address verified directly, then sign in.
    await ctx.database.db
      .update(users)
      .set({ emailVerified: true })
      .where(eq(users.email, credentials.email));
    const response = await call("/sign-in/email", credentials);
    expect(response.status).toBe(200);
    const cookie = response.headers.getSetCookie().find((c) => c.includes("session_token"));
    expect(cookie).toMatch(/^__Secure-taskplanner\.session_token=/);
    expect(cookie).toMatch(/; Secure/);
    expect(cookie).toMatch(/; HttpOnly/);
    expect(cookie).toMatch(/; SameSite=Lax/);
  });
});
