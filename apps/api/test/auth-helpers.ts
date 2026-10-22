import { expect } from "vitest";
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

export function authHelpers(ctx: TestContext) {
  const post = (url: string, payload?: object, cookie?: string) =>
    ctx.app.inject({
      method: "POST",
      url,
      headers: cookie ? { ...sameSite, cookie } : sameSite,
      ...(payload !== undefined && { payload }),
    });

  const signUp = (body: Record<string, unknown>) => post("/api/auth/sign-up/email", body);
  const signIn = (email: string, password: string) =>
    post("/api/auth/sign-in/email", { email, password });

  const me = (cookie?: string) =>
    ctx.app.inject({ method: "GET", url: "/api/v1/me", headers: cookie ? { cookie } : {} });

  /** Signs up and returns the session cookie. */
  const newUser = async (email = "ada@example.test", name = "Ada") => {
    const response = await signUp({ name, email, password: PASSWORD });
    expect(response.statusCode).toBe(200);
    return sessionCookie(response);
  };

  return { post, signUp, signIn, me, newUser };
}
