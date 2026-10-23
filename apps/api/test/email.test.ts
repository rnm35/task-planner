import type { MeResponse } from "@taskplanner/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { emailSendLog, sessions, users, verifications } from "../src/db/schema";
import { emailsSettled } from "../src/email";
import {
  authHelpers,
  linkIn,
  PASSWORD,
  SESSION_COOKIE,
  sessionCookie,
  VERIFIED_PAGE,
} from "./auth-helpers";
import { setupIntegration, TEST_APP_ORIGIN } from "./helpers";

/*
 * Email verification and password reset, end to end. Emails go to an in-memory outbox; tests
 * read the links out of them and follow them the way a browser would.
 */
const ctx = setupIntegration({ sessions: true });
const { post, signUp, signIn, me, lastEmailTo, followLink, newUser } = authHelpers(ctx);

const EMAIL = "ada@example.test";
const RESET_PAGE = "/reset-password";

afterEach(() => {
  vi.useRealTimers();
});

/** Emails sent so far, once the queued ones have gone out. */
async function sentCount(): Promise<number> {
  await emailsSettled();
  return ctx.emails.length;
}

/** Pretend the last emails went out a while ago, so the per-address throttle allows another. */
async function aMinuteLater(): Promise<void> {
  await emailsSettled();
  await ctx.database.db.update(emailSendLog).set({ lastSentAt: sql`now() - interval '2 minutes'` });
}

describe("email verification", () => {
  it("sign-up emails a verification link and creates no session yet", async () => {
    const response = await signUp({ name: "Ada", email: EMAIL, password: PASSWORD });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ token: null });

    const message = await lastEmailTo(EMAIL);
    expect(message.subject).toBe("Confirm your email for Task Planner");
    const link = new URL(linkIn(message));
    expect(link.origin).toBe(TEST_APP_ORIGIN);
    expect(link.pathname).toBe("/api/auth/verify-email");
    expect(link.searchParams.get("callbackURL")).toBe(VERIFIED_PAGE);
    expect(await ctx.database.db.select().from(sessions)).toEqual([]);
  });

  it("an unverified account can't sign in; trying sends a fresh link", async () => {
    await signUp({ name: "Ada", email: EMAIL, password: PASSWORD });
    await aMinuteLater();
    const before = await sentCount();
    const response = await signIn(EMAIL, PASSWORD);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: "EMAIL_NOT_VERIFIED" });
    expect(response.cookies.find((c) => c.name === SESSION_COOKIE)).toBeUndefined();
    expect(await sentCount()).toBe(before + 1);
    expect((await lastEmailTo(EMAIL)).subject).toContain("Confirm");
  });

  it("a wrong password for an unverified account doesn't send anything", async () => {
    await signUp({ name: "Ada", email: EMAIL, password: PASSWORD });
    await aMinuteLater();
    const before = await sentCount();
    expect((await signIn(EMAIL, "not the password at all")).statusCode).toBe(401);
    expect(await sentCount()).toBe(before);
  });

  it("the link verifies the address, signs in once, and redirects to the app", async () => {
    await signUp({ name: "Ada", email: EMAIL, password: PASSWORD });
    const link = linkIn(await lastEmailTo(EMAIL));

    const first = await followLink(link);
    expect(first.statusCode).toBe(302);
    expect(first.headers.location).toBe(VERIFIED_PAGE);
    expect((await me(sessionCookie(first))).statusCode).toBe(200);

    // Clicking the same link again only redirects: it is not a reusable login link.
    const again = await followLink(link);
    expect(again.statusCode).toBe(302);
    expect(again.cookies.find((c) => c.name === SESSION_COOKIE)).toBeUndefined();
    expect(await ctx.database.db.select().from(sessions)).toHaveLength(1);
  });

  it("a tampered link is rejected", async () => {
    await signUp({ name: "Ada", email: EMAIL, password: PASSWORD });
    const link = new URL(linkIn(await lastEmailTo(EMAIL)));
    const token = link.searchParams.get("token") ?? "";
    link.searchParams.set("token", `${token.slice(0, -2)}xx`);
    const response = await followLink(link.toString());
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe(`${VERIFIED_PAGE}?error=INVALID_TOKEN`);
    expect(response.cookies.find((c) => c.name === SESSION_COOKIE)).toBeUndefined();
  });

  it("a link older than an hour is rejected", async () => {
    await signUp({ name: "Ada", email: EMAIL, password: PASSWORD });
    const link = linkIn(await lastEmailTo(EMAIL));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 61 * 60 * 1000);
    const response = await followLink(link);
    expect(response.headers.location).toBe(`${VERIFIED_PAGE}?error=TOKEN_EXPIRED`);
  });

  it("a callback URL outside the app is refused (no open redirect)", async () => {
    await signUp({ name: "Ada", email: EMAIL, password: PASSWORD });
    const link = new URL(linkIn(await lastEmailTo(EMAIL)));
    link.searchParams.set("callbackURL", "https://evil.example/phish");
    const response = await followLink(link.toString());
    expect(response.statusCode).toBe(403);
  });

  it("escapes the user's name in the HTML email", async () => {
    await signUp({
      name: '<a href="https://evil.example">Win</a>',
      email: EMAIL,
      password: PASSWORD,
    });
    const message = await lastEmailTo(EMAIL);
    expect(message.html).not.toContain('<a href="https://evil.example">');
    expect(message.html).toContain("&lt;a href=&quot;https://evil.example&quot;&gt;Win&lt;/a&gt;");
  });
});

describe("sign-up does not reveal which emails have accounts", () => {
  it("answers a duplicate sign-up exactly like a new one, and tells the real owner", async () => {
    const fresh = await signUp({ name: "Grace", email: "grace@example.test", password: PASSWORD });
    await newUser(EMAIL);
    const duplicate = await signUp({ name: "Grace", email: EMAIL, password: PASSWORD });

    expect(duplicate.statusCode).toBe(fresh.statusCode);
    const shape = (body: { token: unknown; user: Record<string, unknown> }) => ({
      token: body.token,
      userKeys: Object.keys(body.user).sort(),
      emailVerified: body.user.emailVerified,
    });
    expect(shape(duplicate.json())).toEqual(shape(fresh.json()));

    const notice = await lastEmailTo(EMAIL);
    expect(notice.subject).toBe("Someone tried to sign up with your email");
    expect(linkIn(notice)).toBe(`${TEST_APP_ORIGIN}/sign-in`);
  });
});

describe("password reset", () => {
  async function requestReset(email: string, redirectTo = RESET_PAGE) {
    return post("/api/auth/request-password-reset", { email, redirectTo });
  }

  /** Follows the emailed link to the app's reset page and returns the token from its URL. */
  async function tokenFromEmail(email: string): Promise<string> {
    const response = await followLink(linkIn(await lastEmailTo(email, "Reset")));
    expect(response.statusCode).toBe(302);
    const location = new URL(response.headers.location as string, TEST_APP_ORIGIN);
    expect(location.pathname).toBe(RESET_PAGE);
    return location.searchParams.get("token") ?? "";
  }

  it("answers the same for known and unknown addresses; only a real account gets an email", async () => {
    await newUser(EMAIL);
    const before = await sentCount();
    const known = await requestReset("ADA@example.test");
    const unknown = await requestReset("nobody@example.test");
    expect(known.statusCode).toBe(200);
    expect(known.json()).toEqual(unknown.json());
    expect(await sentCount()).toBe(before + 1);
    expect((await lastEmailTo(EMAIL)).subject).toBe("Reset your Task Planner password");
  });

  it("sets a new password, signs out every session, and notifies the user", async () => {
    const oldSession = await newUser(EMAIL);
    await requestReset(EMAIL);
    const token = await tokenFromEmail(EMAIL);

    const response = await post("/api/auth/reset-password", {
      token,
      newPassword: "a brand new passphrase",
    });
    expect(response.statusCode).toBe(200);
    // Resetting doesn't sign you in.
    expect(response.cookies.find((c) => c.name === SESSION_COOKIE)).toBeUndefined();

    expect((await me(oldSession)).statusCode).toBe(401);
    expect((await signIn(EMAIL, PASSWORD)).statusCode).toBe(401);
    expect((await signIn(EMAIL, "a brand new passphrase")).statusCode).toBe(200);
    expect((await lastEmailTo(EMAIL)).subject).toBe("Your Task Planner password was changed");
  });

  it("a reset token works once", async () => {
    await newUser(EMAIL);
    await requestReset(EMAIL);
    const token = await tokenFromEmail(EMAIL);
    expect(
      (await post("/api/auth/reset-password", { token, newPassword: "first new passphrase" }))
        .statusCode,
    ).toBe(200);
    const reuse = await post("/api/auth/reset-password", {
      token,
      newPassword: "second new passphrase",
    });
    expect(reuse.statusCode).toBe(400);
    expect((await signIn(EMAIL, "first new passphrase")).statusCode).toBe(200);
  });

  it("enforces the password policy", async () => {
    await newUser(EMAIL);
    await requestReset(EMAIL);
    const token = await tokenFromEmail(EMAIL);
    const response = await post("/api/auth/reset-password", { token, newPassword: "short" });
    expect(response.statusCode).toBe(400);
  });

  it("expires after an hour", async () => {
    await newUser(EMAIL);
    await requestReset(EMAIL);
    const token = await tokenFromEmail(EMAIL);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 61 * 60 * 1000);
    const response = await post("/api/auth/reset-password", {
      token,
      newPassword: "a brand new passphrase",
    });
    expect(response.statusCode).toBe(400);
  });

  it("stores the token only as a hash", async () => {
    await newUser(EMAIL);
    await requestReset(EMAIL);
    const token = await tokenFromEmail(EMAIL);
    const rows = await ctx.database.db
      .select({ identifier: verifications.identifier })
      .from(verifications);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.identifier).not.toContain(token);
  });

  it("refuses to send a reset link pointing outside the app (no open redirect)", async () => {
    await newUser(EMAIL);
    const before = await sentCount();
    const response = await requestReset(EMAIL, "https://evil.example/reset");
    expect(response.statusCode).toBe(403);
    expect(await sentCount()).toBe(before);
  });

  it("an invalid token sends the browser back to the app with an error", async () => {
    const response = await followLink(
      `${TEST_APP_ORIGIN}/api/auth/reset-password/not-a-real-token?callbackURL=${encodeURIComponent(RESET_PAGE)}`,
    );
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe(`${TEST_APP_ORIGIN}${RESET_PAGE}?error=INVALID_TOKEN`);
  });
});

describe("per-address email throttle", () => {
  it("sends at most one email of a kind per address per minute", async () => {
    await newUser(EMAIL);
    const before = await sentCount();
    // Five reset requests at once, as a script trying to flood the inbox would send.
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        post("/api/auth/request-password-reset", { email: EMAIL, redirectTo: RESET_PAGE }),
      ),
    );
    for (const response of responses) expect(response.statusCode).toBe(200);
    expect(await sentCount()).toBe(before + 1);

    await aMinuteLater();
    await post("/api/auth/request-password-reset", { email: EMAIL, redirectTo: RESET_PAGE });
    expect(await sentCount()).toBe(before + 2);
  });

  it("throttles each kind separately", async () => {
    await signUp({ name: "Ada", email: EMAIL, password: PASSWORD });
    // The verification email just went out; a reset request is a different kind.
    await post("/api/auth/request-password-reset", { email: EMAIL, redirectTo: RESET_PAGE });
    await emailsSettled();
    expect(ctx.emails.map((m) => m.subject).sort()).toEqual([
      "Confirm your email for Task Planner",
      "Reset your Task Planner password",
    ]);
  });
});

describe("seeded and verified accounts", () => {
  it("/me works after verification and reflects the account", async () => {
    const cookie = await newUser(EMAIL);
    const [user] = await ctx.database.db.select({ emailVerified: users.emailVerified }).from(users);
    expect(user?.emailVerified).toBe(true);
    expect((await me(cookie)).json<MeResponse>().user.email).toBe(EMAIL);
  });
});
