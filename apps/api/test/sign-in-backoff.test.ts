import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { signInThrottles } from "../src/db/schema";
import { authHelpers, linkIn, PASSWORD, sameSite } from "./auth-helpers";
import { setupIntegration, TEST_APP_ORIGIN } from "./helpers";

/*
 * Per-account backoff after wrong passwords (src/auth/backoff.ts). IP limits are off here, and
 * the attempts come from different addresses, to show the pause follows the account, not the IP.
 */
const ctx = setupIntegration({ sessions: true });
const { post, newUser, lastEmailTo, followLink } = authHelpers(ctx);

const EMAIL = "ada@example.test";
const WRONG = "not the password at all";

let ip = 0;
function signIn(email: string, password: string) {
  ip += 1;
  return ctx.app.inject({
    method: "POST",
    url: "/api/auth/sign-in/email",
    remoteAddress: `192.0.2.${ip % 250}`,
    headers: sameSite,
    payload: { email, password },
  });
}

async function failTimes(email: string, times: number) {
  for (let i = 0; i < times; i++) expect((await signIn(email, WRONG)).statusCode).toBe(401);
}

/** Moves the pause into the past, as if the wait had elapsed. */
async function waitOutPause() {
  await ctx.database.db
    .update(signInThrottles)
    .set({ lockedUntil: sql`now() - interval '1 second'` });
}

describe("sign-in backoff", () => {
  it("pauses an account after 5 wrong passwords, even for the right password", async () => {
    await newUser(EMAIL);
    await failTimes(EMAIL, 5);

    const paused = await signIn(EMAIL, PASSWORD);
    expect(paused.statusCode).toBe(429);
    expect(paused.json()).toMatchObject({ code: "SIGN_IN_PAUSED" });
    expect(paused.headers["retry-after"]).toBe("60");
  });

  it("allows the right password after the pause and then forgets the failures", async () => {
    await newUser(EMAIL);
    await failTimes(EMAIL, 5);
    await waitOutPause();

    expect((await signIn(EMAIL, PASSWORD)).statusCode).toBe(200);
    // Counting starts again: four more mistakes are free.
    await failTimes(EMAIL, 4);
    expect((await signIn(EMAIL, PASSWORD)).statusCode).toBe(200);
  });

  it("doubles the pause for each further failure", async () => {
    await newUser(EMAIL);
    await failTimes(EMAIL, 5);
    await waitOutPause();
    expect((await signIn(EMAIL, WRONG)).statusCode).toBe(401); // 6th failure
    const paused = await signIn(EMAIL, PASSWORD);
    expect(paused.statusCode).toBe(429);
    expect(paused.headers["retry-after"]).toBe("120");
  });

  it("a success before the fifth failure resets the count", async () => {
    await newUser(EMAIL);
    await failTimes(EMAIL, 4);
    expect((await signIn(EMAIL, PASSWORD)).statusCode).toBe(200);
    await failTimes(EMAIL, 4);
    expect((await signIn(EMAIL, PASSWORD)).statusCode).toBe(200);
  });

  it("treats unknown addresses the same way (doesn't reveal which accounts exist)", async () => {
    await failTimes("nobody@example.test", 5);
    const paused = await signIn("nobody@example.test", WRONG);
    expect(paused.statusCode).toBe(429);
    expect(paused.json()).toMatchObject({ code: "SIGN_IN_PAUSED" });
  });

  it("matches the address case-insensitively", async () => {
    await newUser(EMAIL);
    await failTimes("ADA@example.test", 5);
    expect((await signIn(EMAIL, PASSWORD)).statusCode).toBe(429);
  });

  it("only pauses the targeted account", async () => {
    await newUser(EMAIL);
    await newUser("grace@example.test", "Grace");
    await failTimes(EMAIL, 5);
    expect((await signIn("grace@example.test", PASSWORD)).statusCode).toBe(200);
  });

  it("a password reset lifts the pause", async () => {
    await newUser(EMAIL);
    await failTimes(EMAIL, 5);

    await post("/api/auth/request-password-reset", { email: EMAIL, redirectTo: "/reset-password" });
    const redirect = await followLink(linkIn(await lastEmailTo(EMAIL, "Reset")));
    const token = new URL(redirect.headers.location as string, TEST_APP_ORIGIN).searchParams.get(
      "token",
    );
    const reset = await post("/api/auth/reset-password", {
      token,
      newPassword: "a brand new passphrase",
    });
    expect(reset.statusCode).toBe(200);

    expect((await signIn(EMAIL, "a brand new passphrase")).statusCode).toBe(200);
  });
});
