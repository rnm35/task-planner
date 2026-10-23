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

export { authErrorMessage, isChallengeOver } from "./auth-errors";

/** Where verification links send the browser after confirming (see EmailVerified page). */
export const EMAIL_VERIFIED_PATH = "/email-verified";
/** Where password-reset links send the browser (see ResetPassword page). */
export const RESET_PASSWORD_PATH = "/reset-password";
