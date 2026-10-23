import type { MeResponse } from "@taskplanner/shared";
import { eq } from "drizzle-orm";
import { TOTP, URI } from "otpauth";
import { describe, expect, it } from "vitest";
import { twoFactors, verifications } from "../src/db/schema";
import {
  authHelpers,
  cookieFrom,
  linkIn,
  PASSWORD,
  SESSION_COOKIE,
  sessionCookie,
  TWO_FACTOR_COOKIE,
} from "./auth-helpers";
import { setupIntegration } from "./helpers";

/*
 * TOTP multi-factor authentication, end to end over HTTP with real cookies. Codes are computed
 * the way an authenticator app does (otpauth library) from the otpauth:// URI the server returns.
 */
const ctx = setupIntegration({ sessions: true });
const { post, signIn, me, newUser, lastEmailTo, followLink } = authHelpers(ctx);

const EMAIL = "ada@example.test";

function authenticator(totpURI: string): TOTP {
  const otp = URI.parse(totpURI);
  if (!(otp instanceof TOTP)) throw new Error("expected a TOTP URI");
  return otp;
}

/** A 6-digit code that is definitely wrong for this authenticator right now. */
function wrongCode(totp: TOTP): string {
  const valid = new Set(
    [-1, 0, 1].map((step) => totp.generate({ timestamp: Date.now() + step * 30_000 })),
  );
  for (let n = 0; ; n++) {
    const candidate = String(n).padStart(6, "0");
    if (!valid.has(candidate)) return candidate;
  }
}

/** Signs up and completes MFA enrolment; returns the authenticator, codes and new session. */
async function enrolledUser() {
  const cookie = await newUser(EMAIL);
  const enable = await post("/api/auth/two-factor/enable", { password: PASSWORD }, cookie);
  expect(enable.statusCode).toBe(200);
  const { totpURI, backupCodes } = enable.json<{ totpURI: string; backupCodes: string[] }>();
  const totp = authenticator(totpURI);
  const confirm = await post("/api/auth/two-factor/verify-totp", { code: totp.generate() }, cookie);
  expect(confirm.statusCode).toBe(200);
  return { totp, backupCodes, cookie: sessionCookie(confirm), oldCookie: cookie };
}

/** Password step of a sign-in for a user with MFA: returns the pending-challenge cookie. */
async function startChallenge() {
  const response = await signIn(EMAIL, PASSWORD);
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({ twoFactorRedirect: true, twoFactorMethods: ["totp"] });
  return cookieFrom(response, TWO_FACTOR_COOKIE);
}

describe("enrolment", () => {
  it("requires the account password", async () => {
    const cookie = await newUser(EMAIL);
    const response = await post(
      "/api/auth/two-factor/enable",
      { password: "not my password" },
      cookie,
    );
    expect(response.statusCode).toBe(400);
    expect(await ctx.database.db.select().from(twoFactors)).toEqual([]);
  });

  it("returns an otpauth URI and 10 recovery codes, and stores only encrypted secrets", async () => {
    const cookie = await newUser(EMAIL);
    const response = await post("/api/auth/two-factor/enable", { password: PASSWORD }, cookie);
    const { totpURI, backupCodes } = response.json<{ totpURI: string; backupCodes: string[] }>();

    const totp = authenticator(totpURI);
    expect(totp.issuer).toBe("TaskPlanner");
    expect(totpURI.startsWith("otpauth://totp/TaskPlanner:ada%40example.test?")).toBe(true);
    expect(totp.label).toBe(EMAIL);
    expect([totp.algorithm, totp.digits, totp.period]).toEqual(["SHA1", 6, 30]);
    expect(backupCodes).toHaveLength(10);
    for (const code of backupCodes) expect(code).toMatch(/^[A-Za-z0-9]{5}-[A-Za-z0-9]{5}$/);
    expect(new Set(backupCodes).size).toBe(10);

    const [row] = await ctx.database.db.select().from(twoFactors);
    expect(row?.verified).toBe(false);
    expect(row?.secret).not.toContain(totp.secret.base32);
    expect(row?.secret).not.toContain(new URL(totpURI).searchParams.get("secret"));
    for (const code of backupCodes) expect(row?.backupCodes).not.toContain(code);
  });

  it("is not enforced until a code is confirmed (a mis-scanned QR can't lock you out)", async () => {
    const cookie = await newUser(EMAIL);
    await post("/api/auth/two-factor/enable", { password: PASSWORD }, cookie);
    expect((await me(cookie)).json<MeResponse>().user.twoFactorEnabled).toBe(false);
    const response = await signIn(EMAIL, PASSWORD);
    expect(response.json()).not.toHaveProperty("twoFactorRedirect");
    expect(sessionCookie(response)).toBeTruthy();
  });

  it("rejects a wrong confirmation code", async () => {
    const cookie = await newUser(EMAIL);
    const enable = await post("/api/auth/two-factor/enable", { password: PASSWORD }, cookie);
    const totp = authenticator(enable.json<{ totpURI: string }>().totpURI);
    const response = await post(
      "/api/auth/two-factor/verify-totp",
      { code: wrongCode(totp) },
      cookie,
    );
    expect(response.statusCode).toBe(401);
    expect((await me(cookie)).json<MeResponse>().user.twoFactorEnabled).toBe(false);
  });

  it("switches MFA on with a correct code and replaces the session (old token stops working)", async () => {
    const { cookie, oldCookie } = await enrolledUser();
    expect(cookie).not.toBe(oldCookie);
    expect((await me(oldCookie)).statusCode).toBe(401);
    const body = (await me(cookie)).json<MeResponse>();
    expect(body.user.twoFactorEnabled).toBe(true);
    const [row] = await ctx.database.db.select().from(twoFactors);
    expect(row?.verified).toBe(true);
  });
});

describe("sign-in with MFA", () => {
  it("a correct password alone creates no session", async () => {
    await enrolledUser();
    const response = await signIn(EMAIL, PASSWORD);
    expect(response.json()).toEqual({ twoFactorRedirect: true, twoFactorMethods: ["totp"] });
    expect(
      response.cookies.find((c) => c.name === SESSION_COOKIE && c.value !== ""),
    ).toBeUndefined();
    const challenge = response.cookies.find((c) => c.name === TWO_FACTOR_COOKIE);
    expect(challenge).toMatchObject({ httpOnly: true, sameSite: "Lax", maxAge: 600 });
    // The challenge cookie is not a session.
    expect((await me(cookieFrom(response, TWO_FACTOR_COOKIE))).statusCode).toBe(401);
  });

  it("password + current TOTP code signs in", async () => {
    const { totp } = await enrolledUser();
    const challenge = await startChallenge();
    const response = await post(
      "/api/auth/two-factor/verify-totp",
      { code: totp.generate() },
      challenge,
    );
    expect(response.statusCode).toBe(200);
    expect((await me(sessionCookie(response))).json<MeResponse>().user.twoFactorEnabled).toBe(true);
  });

  it("accepts the previous time step (clock drift) but not one from two minutes ago", async () => {
    const { totp } = await enrolledUser();
    const previous = totp.generate({ timestamp: Date.now() - 30_000 });
    const ok = await post(
      "/api/auth/two-factor/verify-totp",
      { code: previous },
      await startChallenge(),
    );
    expect(ok.statusCode).toBe(200);

    const stale = totp.generate({ timestamp: Date.now() - 120_000 });
    if ([-1, 0, 1].some((s) => totp.generate({ timestamp: Date.now() + s * 30_000 }) === stale))
      return;
    const rejected = await post(
      "/api/auth/two-factor/verify-totp",
      { code: stale },
      await startChallenge(),
    );
    expect(rejected.statusCode).toBe(401);
  });

  it("gives each challenge 5 attempts, then requires signing in again", async () => {
    const { totp } = await enrolledUser();
    const challenge = await startChallenge();
    for (let i = 0; i < 5; i++) {
      const response = await post(
        "/api/auth/two-factor/verify-totp",
        { code: wrongCode(totp) },
        challenge,
      );
      expect(response.statusCode).toBe(401);
    }
    const tooLate = await post(
      "/api/auth/two-factor/verify-totp",
      { code: totp.generate() },
      challenge,
    );
    expect(tooLate.statusCode).toBe(400);
    expect(tooLate.json()).toMatchObject({ code: "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE" });
    expect(
      tooLate.cookies.find((c) => c.name === SESSION_COOKIE && c.value !== ""),
    ).toBeUndefined();
  });

  it("locks MFA for the account after 10 wrong codes, even for a correct one", async () => {
    const { totp } = await enrolledUser();
    for (let round = 0; round < 2; round++) {
      const challenge = await startChallenge();
      for (let i = 0; i < 5; i++) {
        await post("/api/auth/two-factor/verify-totp", { code: wrongCode(totp) }, challenge);
      }
    }
    const locked = await post(
      "/api/auth/two-factor/verify-totp",
      { code: totp.generate() },
      await startChallenge(),
    );
    expect(locked.statusCode).toBe(429);

    // After the lock expires (15 minutes; simulated), the right code works again.
    await ctx.database.db.update(twoFactors).set({ lockedUntil: new Date(Date.now() - 1000) });
    const unlocked = await post(
      "/api/auth/two-factor/verify-totp",
      { code: totp.generate() },
      await startChallenge(),
    );
    expect(unlocked.statusCode).toBe(200);
  });

  it("an expired challenge can't be completed", async () => {
    const { totp } = await enrolledUser();
    const challenge = await startChallenge();
    await ctx.database.db.update(verifications).set({ expiresAt: new Date(Date.now() - 1000) });
    const response = await post(
      "/api/auth/two-factor/verify-totp",
      { code: totp.generate() },
      challenge,
    );
    expect(response.statusCode).toBe(401);
  });

  it("can't be completed without the challenge cookie (no password step, no session)", async () => {
    const { totp } = await enrolledUser();
    const response = await post("/api/auth/two-factor/verify-totp", { code: totp.generate() });
    expect(response.statusCode).toBe(401);
  });
});

describe("recovery codes", () => {
  it("each code signs in once and is then used up", async () => {
    const { backupCodes } = await enrolledUser();
    const code = backupCodes[0]!;
    const first = await post(
      "/api/auth/two-factor/verify-backup-code",
      { code },
      await startChallenge(),
    );
    expect(first.statusCode).toBe(200);
    expect((await me(sessionCookie(first))).statusCode).toBe(200);

    const again = await post(
      "/api/auth/two-factor/verify-backup-code",
      { code },
      await startChallenge(),
    );
    expect(again.statusCode).toBe(401);
    // Another unused code still works.
    const next = await post(
      "/api/auth/two-factor/verify-backup-code",
      { code: backupCodes[1]! },
      await startChallenge(),
    );
    expect(next.statusCode).toBe(200);
  });

  it("regenerating them (password required) invalidates the old set", async () => {
    const { backupCodes, cookie } = await enrolledUser();
    const wrong = await post(
      "/api/auth/two-factor/generate-backup-codes",
      { password: "nope nope nope" },
      cookie,
    );
    expect(wrong.statusCode).toBe(400);

    const response = await post(
      "/api/auth/two-factor/generate-backup-codes",
      { password: PASSWORD },
      cookie,
    );
    expect(response.statusCode).toBe(200);
    const fresh = response.json<{ backupCodes: string[] }>().backupCodes;
    expect(fresh).toHaveLength(10);
    expect(fresh).not.toContain(backupCodes[0]);

    const old = await post(
      "/api/auth/two-factor/verify-backup-code",
      { code: backupCodes[0]! },
      await startChallenge(),
    );
    expect(old.statusCode).toBe(401);
    const current = await post(
      "/api/auth/two-factor/verify-backup-code",
      { code: fresh[0]! },
      await startChallenge(),
    );
    expect(current.statusCode).toBe(200);
  });
});

describe("password reset with MFA on", () => {
  it("doesn't bypass MFA: the new password still needs a code", async () => {
    const { totp } = await enrolledUser();
    await post("/api/auth/request-password-reset", { email: EMAIL, redirectTo: "/reset-password" });
    const redirect = await followLink(linkIn(await lastEmailTo(EMAIL, "Reset")));
    const token = new URL(redirect.headers.location as string, "http://app.test").searchParams.get(
      "token",
    );
    const reset = await post("/api/auth/reset-password", {
      token,
      newPassword: "a brand new passphrase",
    });
    expect(reset.statusCode).toBe(200);

    const signInResponse = await signIn(EMAIL, "a brand new passphrase");
    expect(signInResponse.json()).toMatchObject({ twoFactorRedirect: true });
    const challenge = cookieFrom(signInResponse, TWO_FACTOR_COOKIE);
    const verified = await post(
      "/api/auth/two-factor/verify-totp",
      { code: totp.generate() },
      challenge,
    );
    expect(verified.statusCode).toBe(200);
  });
});

describe("turning MFA off", () => {
  it("requires the password, then sign-in needs only the password again", async () => {
    const { cookie } = await enrolledUser();
    const wrong = await post(
      "/api/auth/two-factor/disable",
      { password: "nope nope nope" },
      cookie,
    );
    expect(wrong.statusCode).toBe(400);

    const response = await post("/api/auth/two-factor/disable", { password: PASSWORD }, cookie);
    expect(response.statusCode).toBe(200);
    const after = response.cookies.some((c) => c.name === SESSION_COOKIE)
      ? sessionCookie(response)
      : cookie;
    expect((await me(after)).json<MeResponse>().user.twoFactorEnabled).toBe(false);

    const signInResponse = await signIn(EMAIL, PASSWORD);
    expect(signInResponse.json()).not.toHaveProperty("twoFactorRedirect");
    expect(
      await ctx.database.db.select().from(twoFactors).where(eq(twoFactors.verified, true)),
    ).toEqual([]);
  });

  it("is protected against cross-site requests like every other cookie-authenticated write", async () => {
    const { cookie } = await enrolledUser();
    const response = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/two-factor/disable",
      headers: { cookie, origin: "https://evil.example" },
      payload: { password: PASSWORD },
    });
    expect(response.statusCode).toBe(403);
    expect((await me(cookie)).json<MeResponse>().user.twoFactorEnabled).toBe(true);
  });
});
