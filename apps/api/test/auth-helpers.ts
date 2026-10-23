import { expect } from "vitest";
import { emailsSettled } from "../src/email";
import { TEST_APP_ORIGIN, type TestContext } from "./helpers";

/** Cookie-level helpers for tests that drive Better Auth over HTTP, like a browser would. */

export const SESSION_COOKIE = "taskplanner.session_token";
export const TWO_FACTOR_COOKIE = "taskplanner.two_factor";
export const PASSWORD = "correct horse battery staple";
/** Headers a same-origin browser request carries (passes the CSRF origin check). */
export const sameSite = { origin: TEST_APP_ORIGIN };

type CookieResponse = { cookies: Array<{ name: string; value: string }> };

/** "name=value" for a cookie a response set, i.e. what the browser would send back. */
export function cookieFrom(response: CookieResponse, name: string): string {
  const cookie = response.cookies.find((c) => c.name === name);
  if (!cookie) throw new Error(`no ${name} cookie set`);
  return `${cookie.name}=${cookie.value}`;
}

export function sessionCookie(response: CookieResponse): string {
  return cookieFrom(response, SESSION_COOKIE);
}

/** Where the web app wants verification links to land (see the sign-up page). */
export const VERIFIED_PAGE = "/email-verified";

/** The first link in an email's text part. */
export function linkIn(message: { text: string }): string {
  const match = /https?:\/\/\S+/.exec(message.text);
  if (!match) throw new Error("no link in email");
  return match[0];
}

export function authHelpers(ctx: TestContext) {
  const post = (url: string, payload?: object, cookie?: string) =>
    ctx.app.inject({
      method: "POST",
      url,
      headers: cookie ? { ...sameSite, cookie } : sameSite,
      ...(payload !== undefined && { payload }),
    });

  const signUp = (body: Record<string, unknown>) =>
    post("/api/auth/sign-up/email", { callbackURL: VERIFIED_PAGE, ...body });
  const signIn = (email: string, password: string) =>
    post("/api/auth/sign-in/email", { email, password, callbackURL: VERIFIED_PAGE });

  const me = (cookie?: string) =>
    ctx.app.inject({ method: "GET", url: "/api/v1/me", headers: cookie ? { cookie } : {} });

  /** The newest email sent to `address` (throws if none), once queued emails have gone out. */
  const lastEmailTo = async (address: string, subjectIncludes?: string) => {
    await emailsSettled();
    const message = ctx.emails.findLast(
      (m) => m.to === address && (!subjectIncludes || m.subject.includes(subjectIncludes)),
    );
    if (!message)
      throw new Error(`no email to ${address}${subjectIncludes ? ` (${subjectIncludes})` : ""}`);
    return message;
  };

  /** Opens a link from an email, as a browser would (a plain GET, no Origin header). */
  const followLink = (link: string, cookie?: string) => {
    const url = new URL(link);
    return ctx.app.inject({
      method: "GET",
      url: url.pathname + url.search,
      headers: cookie ? { cookie } : {},
    });
  };

  /** Signs up, clicks the verification link, and returns the resulting session cookie. */
  const newUser = async (email = "ada@example.test", name = "Ada") => {
    const response = await signUp({ name, email, password: PASSWORD });
    expect(response.statusCode).toBe(200);
    const verified = await followLink(linkIn(await lastEmailTo(email.toLowerCase(), "Confirm")));
    expect(verified.statusCode).toBe(302);
    return sessionCookie(verified);
  };

  return { post, signUp, signIn, me, lastEmailTo, followLink, newUser };
}
