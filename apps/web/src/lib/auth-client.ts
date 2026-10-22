import { createAuthClient } from "better-auth/react";
import { twoFactorClient } from "better-auth/client/plugins";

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
  // Adds authClient.twoFactor.* (enable, verifyTotp, verifyBackupCode, disable, ...).
  plugins: [twoFactorClient()],
});

/** Messages for the error codes the auth endpoints return; anything else uses the server text. */
const MESSAGES: Record<string, string> = {
  INVALID_PASSWORD: "That password isn't right.",
  INVALID_CODE: "That code didn't work. Check your authenticator app and try again.",
  INVALID_BACKUP_CODE: "That recovery code isn't valid, or it has already been used.",
  TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE: "Too many attempts. Please sign in again.",
  ACCOUNT_TEMPORARILY_LOCKED: "Too many incorrect codes. Please wait 15 minutes and try again.",
  INVALID_TWO_FACTOR_COOKIE: "This sign-in has expired. Please sign in again.",
  EMAIL_NOT_VERIFIED:
    "Please confirm your email address first. We've just sent you a new link; check your inbox.",
  INVALID_TOKEN: "This link is invalid or has already been used.",
  TOKEN_EXPIRED: "This link has expired.",
};

/** Where verification links send the browser after confirming (see EmailVerified page). */
export const EMAIL_VERIFIED_PATH = "/email-verified";
/** Where password-reset links send the browser (see ResetPassword page). */
export const RESET_PASSWORD_PATH = "/reset-password";

/** Better Auth reports errors as `{ code?, message?, status }`; turn them into a user message. */
export function authErrorMessage(error: {
  code?: string | undefined;
  message?: string | undefined;
  status: number;
}): string {
  if (error.code && MESSAGES[error.code]) return MESSAGES[error.code]!;
  if (error.status === 429) return "Too many attempts. Please wait a moment and try again.";
  return error.message ?? "Something went wrong. Please try again.";
}

/** Errors after which the pending MFA sign-in can't continue (start again from the password). */
export function isChallengeOver(error: { code?: string | undefined }): boolean {
  return (
    error.code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE" ||
    error.code === "INVALID_TWO_FACTOR_COOKIE"
  );
}
