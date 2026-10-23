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

/** Better Auth reports errors as `{ code?, message?, status }`; turn them into a user message. */
export function authErrorMessage(error: {
  code?: string | undefined;
  message?: string | undefined;
  status: number;
}): string {
  if (error.code && MESSAGES[error.code]) return MESSAGES[error.code]!;
  // The account's sign-in is paused after repeated wrong passwords; the server says for how long.
  if (error.code === "SIGN_IN_PAUSED" && error.message) return error.message;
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
