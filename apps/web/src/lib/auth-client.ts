import { createAuthClient } from "better-auth/react";

/*
 * Better Auth's browser client: thin wrappers around fetch() for /api/auth/*. The session itself
 * lives in an HttpOnly cookie that this code can never read; the browser attaches it to every
 * same-origin request. The API base URL may point at another origin (VITE_API_URL); auth then
 * lives on that origin too.
 */
const apiUrl = import.meta.env.VITE_API_URL;
const authOrigin = apiUrl ? new URL(apiUrl, window.location.origin).origin : window.location.origin;

export const authClient = createAuthClient({
  baseURL: authOrigin,
  basePath: "/api/auth",
  fetchOptions: { credentials: "include" },
});

/** Better Auth reports errors as `{ message, status }`; turn them into a user-facing message. */
export function authErrorMessage(error: { message?: string | undefined; status: number }): string {
  if (error.status === 429) return "Too many attempts. Please wait a moment and try again.";
  return error.message ?? "Something went wrong. Please try again.";
}
