import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, signUpBodySchema } from "@taskplanner/shared";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { twoFactor } from "better-auth/plugins";
import type { Config } from "../config";
import type { Db } from "../db/client";
import { accounts, sessions, twoFactors, users, verifications } from "../db/schema";
import { deliverInBackground, type EmailSender } from "../email";
import {
  existingAccountMessage,
  passwordChangedMessage,
  resetPasswordMessage,
  verifyEmailMessage,
} from "../email/templates";
import { createPersonalWorkspace } from "../repositories/workspaces";
import { hashPassword, verifyPassword } from "./password";

export type AuthConfig = Pick<Config, "NODE_ENV" | "AUTH_SECRET" | "APP_ORIGIN" | "CORS_ORIGINS">;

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
      schema: { users, sessions, accounts, verifications, twoFactors },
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
        deliverInBackground(email, existingAccountMessage(user, config.APP_ORIGIN));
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
        deliverInBackground(email, resetPasswordMessage(user, url));
      },
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: async ({ user }) => {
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
        deliverInBackground(email, verifyEmailMessage(user, url));
      },
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: 60 * 60,
    },

    // Store verification identifiers (password-reset tokens, MFA challenge ids) as hashes, so a
    // copy of the database can't be used to reset anyone's password.
    verification: { storeIdentifier: "hashed" },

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
        if (ctx.path !== "/sign-up/email") return;
        const result = signUpBodySchema.safeParse(ctx.body);
        if (!result.success) {
          throw new APIError("BAD_REQUEST", {
            message: result.error.issues[0]?.message ?? "Invalid sign-up details",
          });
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
