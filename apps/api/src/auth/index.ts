import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, signUpBodySchema } from "@taskplanner/shared";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { twoFactor } from "better-auth/plugins";
import type { Config } from "../config";
import type { Db } from "../db/client";
import { accounts, rateLimits, sessions, twoFactors, users, verifications } from "../db/schema";
import { deliverInBackground, type EmailMessage, type EmailSender } from "../email";
import {
  existingAccountMessage,
  passwordChangedMessage,
  resetPasswordMessage,
  verifyEmailMessage,
} from "../email/templates";
import {
  claimEmailSlot,
  clearSignInFailures,
  recordSignInFailure,
  signInPausedFor,
} from "../repositories/abuse";
import { createPersonalWorkspace } from "../repositories/workspaces";
import { demoAccounts, isDemoEmail } from "./demo";
import { hashPassword, verifyPassword } from "./password";

export type AuthConfig = Pick<
  Config,
  "NODE_ENV" | "AUTH_SECRET" | "APP_ORIGIN" | "CORS_ORIGINS" | "RATE_LIMIT_ENABLED"
>;

/** At most one email of each kind per address per minute, however often it is requested. */
export const EMAIL_RESEND_INTERVAL_SECONDS = 60;

/** Origins allowed to make state-changing, cookie-authenticated requests (CSRF allowlist). */
export function trustedOrigins(config: AuthConfig): string[] {
  return [config.APP_ORIGIN, ...config.CORS_ORIGINS];
}

/**
 * Authentication with Better Auth: it owns sign-up, sign-in, sessions and sign-out; we own the
 * database (Drizzle tables in db/schema.ts), password hashing (Argon2id) and what a new account
 * gets (a personal workspace).
 *
 * How a request is authenticated:
 * 1. Sign-in verifies the password against the Argon2id hash in `accounts.password`, creates a
 *    row in `sessions` with a random token, and sets a cookie containing that token plus an HMAC
 *    signature (keyed by AUTH_SECRET, so a forged cookie is rejected before any DB lookup).
 * 2. The cookie is HttpOnly (JavaScript can't read it, so XSS can't steal it), SameSite=Lax
 *    (browsers don't attach it to cross-site POST/fetch, the main CSRF vector) and Secure in
 *    production (HTTPS only, with the __Secure- name prefix).
 * 3. Each API request looks the token up in `sessions` (http/actor.ts). No session data is
 *    cached in the cookie, so deleting session rows takes effect on the very next request:
 *    that is how sign-out and "sign out everywhere" work.
 * 4. Sessions last 7 days and slide: a session used after a day gets its expiry pushed back.
 */
export function createAuth(db: Db, config: AuthConfig, email: EmailSender) {
  // Emails anyone can trigger for an address (verification, reset, "you already have an
  // account") are throttled per address, so these endpoints can't be used to flood an inbox.
  // The check runs in the background with the send, so response timing doesn't reveal it.
  // Demo addresses (auth/demo.ts) have no inbox, so nothing is ever sent to them.
  const sendThrottled = (kind: string, message: EmailMessage) => {
    if (isDemoEmail(message.to)) return;
    deliverInBackground(email, message, () =>
      claimEmailSlot(db, message.to, kind, EMAIL_RESEND_INTERVAL_SECONDS),
    );
  };

  return betterAuth({
    appName: "Task Planner",
    secret: config.AUTH_SECRET,
    // The browser-facing origin; /api/auth is proxied to this API, so auth is same-origin.
    baseURL: config.APP_ORIGIN,
    basePath: "/api/auth",
    trustedOrigins: trustedOrigins(config),
    telemetry: { enabled: false },

    database: drizzleAdapter(db, {
      provider: "pg",
      usePlural: true, // model "user" → table object `users`, etc.
      schema: { users, sessions, accounts, verifications, twoFactors, rateLimits },
    }),

    plugins: [
      /*
       * Multi-factor authentication with TOTP (RFC 6238, the codes authenticator apps show).
       *
       * Enrolment: POST /two-factor/enable (requires the password again) creates an encrypted
       * shared secret and 10 recovery codes and returns them once, with an otpauth:// URI the
       * web app renders as a QR code. MFA only switches on after POST /two-factor/verify-totp
       * with a correct code; that also replaces the session (old token deleted).
       *
       * Sign-in: a correct password no longer creates a session. Instead the response says
       * `twoFactorRedirect: true` and sets a signed `two_factor` cookie (10 minutes) that names
       * a pending challenge; a correct TOTP or recovery code then creates the session.
       *
       * Brute-force limits: a code is 6 digits (1 in 10^6), each challenge allows 5 tries, and 10
       * wrong codes in a row lock MFA for the account for 15 minutes. Codes are accepted for
       * ±1 time step (about 90 seconds) to tolerate clock drift.
       */
      twoFactor({
        // No spaces: the otpauth:// URI encodes a space as %20 in the label but as "+" in the
        // issuer parameter, which some authenticator apps then display or compare literally.
        issuer: "TaskPlanner",
        totpOptions: { digits: 6, period: 30 },
        backupCodeOptions: { amount: 10, length: 10, storeBackupCodes: "encrypted" },
        // Show the QR code first; MFA is only enforced once a code has been confirmed.
        skipVerificationOnEnable: false,
        twoFactorCookieMaxAge: 10 * 60,
        accountLockout: { enabled: true, maxFailedAttempts: 10, durationSeconds: 15 * 60 },
      }),
      // "Try the demo": throwaway accounts with sample boards (see auth/demo.ts).
      demoAccounts(db),
    ],

    user: {
      // Better Auth calls it `name`; our column (and API) calls it `displayName`.
      fields: { name: "displayName" },
    },

    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      /*
       * No session until the email address is confirmed. This proves the user controls the
       * inbox that password resets go to, and stops anyone squatting an account on someone
       * else's address. It also makes sign-up enumeration-safe: signing up with an address that
       * already has an account returns the same response as a new sign-up (Better Auth even
       * hashes the password to keep the timing the same), and the owner gets an email instead.
       */
      requireEmailVerification: true,
      onExistingUserSignUp: async ({ user }) => {
        sendThrottled("existing-account", existingAccountMessage(user, config.APP_ORIGIN));
      },
      password: { hash: hashPassword, verify: verifyPassword },

      /*
       * Password reset: POST /request-password-reset always answers the same way, whether or not
       * the address has an account. For a real account it stores a random single-use token
       * (24 characters, hashed at rest, see `verification` below) valid for 1 hour, and emails
       * a link. The link checks the token and redirects to the web app's /reset-password page,
       * which posts the new password with the token. Every session is then revoked, and the
       * user is told their password changed. MFA still applies at the next sign-in.
       */
      sendResetPassword: async ({ user, url }) => {
        sendThrottled("reset-password", resetPasswordMessage(user, url));
      },
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: async ({ user }) => {
        // Proving control of the inbox also lifts any sign-in pause (see auth/backoff.ts).
        await clearSignInFailures(db, user.email);
        // Not throttled: it only follows a successful reset, and the owner must always hear.
        deliverInBackground(email, passwordChangedMessage(user, config.APP_ORIGIN));
      },
    },

    /*
     * Verification links carry a signed (HS256, AUTH_SECRET) token naming the address, valid for
     * 1 hour. The first click marks the email verified and signs the user in; later clicks of
     * the same link only redirect (no new session), so a leaked old link isn't a login link.
     * Signing in to an unverified account sends a fresh link.
     */
    emailVerification: {
      sendVerificationEmail: async ({ user, url }) => {
        sendThrottled("verify-email", verifyEmailMessage(user, url));
      },
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: 60 * 60,
    },

    // Store verification identifiers (password-reset tokens, MFA challenge ids) as hashes, so a
    // copy of the database can't be used to reset anyone's password.
    verification: { storeIdentifier: "hashed" },

    /*
     * Per-IP request limits on the auth endpoints, counted in Postgres (`rate_limits`) so every
     * API instance shares one count and a restart doesn't reset it. Better Auth increments with
     * conditional UPDATEs, so concurrent requests can't all slip under the limit. The client
     * IP is the one Fastify resolved (see http/routes/auth.ts and TRUST_PROXY).
     *
     * Limits are per IP per path, generous enough for a person and tight enough for a script:
     * the per-account backoff below covers attacks spread over many IPs.
     */
    rateLimit: {
      enabled: config.RATE_LIMIT_ENABLED,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-up/email": { window: 10 * 60, max: 5 },
        "/request-password-reset": { window: 10 * 60, max: 5 },
        "/send-verification-email": { window: 10 * 60, max: 5 },
        "/reset-password": { window: 10 * 60, max: 10 },
        "/two-factor/*": { window: 60, max: 10 },
      },
    },

    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // refresh expiry at most once a day
      // Off on purpose: a cached session in the cookie would keep a revoked session alive
      // until the cache expired.
      cookieCache: { enabled: false },
    },

    advanced: {
      cookiePrefix: "taskplanner",
      useSecureCookies: config.NODE_ENV === "production",
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax", path: "/" },
      // Better Auth checks Origin against trustedOrigins on every state-changing request that
      // carries cookies, but silently skips that check when it detects a test runner. Set it
      // explicitly so tests exercise exactly the production behaviour.
      disableOriginCheck: false,
      disableCSRFCheck: false,
      // Our primary keys are UUIDs generated by Postgres (gen_random_uuid()).
      database: { generateId: "uuid" },
    },

    hooks: {
      // Validate sign-up with the same Zod schema the web form uses (name rules, email shape),
      // before Better Auth touches the database.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email") {
          const result = signUpBodySchema.safeParse(ctx.body);
          if (!result.success) {
            throw new APIError("BAD_REQUEST", {
              message: result.error.issues[0]?.message ?? "Invalid sign-up details",
            });
          }
          // The demo domain is reserved for demo accounts.
          if (isDemoEmail(result.data.email)) {
            throw new APIError("BAD_REQUEST", { message: "Please use a real email address" });
          }
        }

        // Demo accounts have no password and no inbox. Credential changes would fail for lack
        // of a password anyway; refusing them up front gives a clear answer and doesn't depend
        // on that.
        if (DEMO_BLOCKED_PATHS.some((prefix) => ctx.path.startsWith(prefix))) {
          const session = await getSessionFromCtx<{ demoExpiresAt?: Date | null }>(ctx);
          if (session?.user.demoExpiresAt) {
            throw new APIError("FORBIDDEN", {
              code: "DEMO_ACCOUNT",
              message: "Demo accounts can't change sign-in settings. Create an account to do that.",
            });
          }
        }

        // Per-account backoff (auth/backoff.ts): while paused, refuse every attempt, right or
        // wrong, before the password is even checked. Unknown addresses are counted and paused
        // the same way, so the response never reveals whether an account exists.
        if (ctx.path === "/sign-in/email") {
          const address = signInEmail(ctx.body);
          const seconds = address ? await signInPausedFor(db, address) : 0;
          if (seconds > 0) {
            throw new APIError(
              "TOO_MANY_REQUESTS",
              {
                code: "SIGN_IN_PAUSED",
                message: `Too many failed attempts. Try again in ${formatWait(seconds)}, or reset your password.`,
              },
              { "retry-after": String(seconds) },
            );
          }
        }
      }),

      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/email") return;
        const address = signInEmail(ctx.body);
        if (!address) return;
        const outcome = ctx.context.returned;
        if (isAPIError(outcome)) {
          // 401 is "wrong email or password"; other errors (unverified email, our own pause)
          // aren't guesses at the password.
          if (outcome.statusCode === 401) await recordSignInFailure(db, address);
        } else {
          // Correct password (including the first step of an MFA sign-in).
          await clearSignInFailures(db, address);
        }
      }),
    },

    databaseHooks: {
      user: {
        create: {
          // Every account starts with its own workspace, so the app is usable straight away.
          after: async (user) => {
            await createPersonalWorkspace(db, user.id, user.name);
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

/** The address a sign-in request is for, normalised the way Better Auth stores it. */
function signInEmail(body: unknown): string | null {
  const value = (body as { email?: unknown } | undefined)?.email;
  return typeof value === "string" && value.length > 0 ? value.trim().toLowerCase() : null;
}

function formatWait(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  return minutes <= 1 ? "a minute" : `${minutes} minutes`;
}

/** Endpoints a demo account may not use: they set up passwords, emails or second factors. */
const DEMO_BLOCKED_PATHS = ["/change-password", "/change-email", "/two-factor/", "/delete-user"];
