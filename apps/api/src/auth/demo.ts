import { randomUUID } from "node:crypto";
import { toIsoDate } from "@taskplanner/shared";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import type { Db } from "../db/client";
import {
  addSampleBoards,
  countActiveDemoAccounts,
  deleteExpiredDemoAccounts,
} from "../repositories/demo";

/*
 * "Try the demo": one click gives each visitor their own throwaway account with sample boards,
 * so a reviewer can try everything (edit, invite, switch roles) without signing up, and without
 * seeing or breaking anyone else's demo. A single shared demo login would let one visitor change
 * its password or enable MFA and lock everyone else out.
 *
 * - The account has an address on a reserved `.invalid` domain (RFC 2606: guaranteed never to
 *   resolve) and no password, so nobody can sign in to it, reset it or enrol MFA on it. The only
 *   way in is the session cookie this endpoint sets.
 * - That session is a browser-session cookie with a fixed 24-hour lifetime ("don't remember me"
 *   sessions aren't extended by the sliding refresh), and the account itself expires at the same
 *   time. The session resolver also refuses expired demo accounts (http/actor.ts), so expiry
 *   holds even before the cleanup job deletes them.
 * - Expired accounts and their workspaces are deleted each time a demo starts and by
 *   `pnpm db:cleanup` (meant to run nightly).
 * - Only our own pages can start a demo (the auth bridge checks Origin on every auth POST).
 * - Abuse: 10 demos per IP per hour (Better Auth's limiter), and at most DEMO_MAX_ACTIVE live
 *   demo accounts, so a script can't fill the database.
 */
export const DEMO_EMAIL_DOMAIN = "demo.taskplanner.invalid";
export const DEMO_LIFETIME_SECONDS = 24 * 60 * 60;
export const DEMO_MAX_ACTIVE = 500;

export function isDemoEmail(email: string): boolean {
  return email.trim().toLowerCase().endsWith(`@${DEMO_EMAIL_DOMAIN}`);
}

export function demoAccounts(db: Db) {
  return {
    id: "demo-accounts",
    schema: {
      user: {
        fields: {
          // input: false, so sign-up and update-user can't set it.
          demoExpiresAt: { type: "date", required: false, input: false },
        },
      },
    },
    endpoints: {
      startDemo: createAuthEndpoint("/demo/start", { method: "POST" }, async (ctx) => {
        await deleteExpiredDemoAccounts(db);
        if ((await countActiveDemoAccounts(db)) >= DEMO_MAX_ACTIVE) {
          throw new APIError("SERVICE_UNAVAILABLE", {
            code: "DEMO_BUSY",
            message: "The demo is busy right now. Please try again later, or create an account.",
          });
        }

        // createUser runs the same database hooks as a sign-up, so the account gets its
        // personal workspace; the sample boards go into it.
        const demoExpiresAt = new Date(Date.now() + DEMO_LIFETIME_SECONDS * 1000);
        const user = await ctx.context.internalAdapter.createUser(
          {
            email: `demo-${randomUUID()}@${DEMO_EMAIL_DOMAIN}`,
            name: "Demo visitor",
            emailVerified: true,
            demoExpiresAt,
          },
          { method: "anonymous" },
        );
        await addSampleBoards(db, user.id, toIsoDate(new Date()));

        // dontRememberMe: the session lasts 1 day, isn't refreshed, and the cookie has no
        // Max-Age (it goes when the browser closes).
        const session = await ctx.context.internalAdapter.createSession(user.id, true);
        await setSessionCookie(ctx, { session, user }, true);
        return ctx.json({ user: { id: user.id, demoExpiresAt: demoExpiresAt.toISOString() } });
      }),
    },
    rateLimit: [{ pathMatcher: (path: string) => path === "/demo/start", window: 3600, max: 10 }],
  } satisfies BetterAuthPlugin;
}
