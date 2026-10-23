import { pathToFileURL } from "node:url";
import { emailSchema, passwordSchema } from "@taskplanner/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { hashPassword } from "../auth/password";
import { loadDotEnv } from "../config";
import { createDatabase, type Db } from "./client";
import { insertSampleBoards } from "./sample-data";
import { accounts, memberships, users, workspaces } from "./schema";

export const DEMO_WORKSPACE_NAME = "Demo workspace";

/**
 * Creates (or resets) the demo user with an email + password login, and replaces their demo
 * workspace. The password is stored exactly as a real sign-up would store it: an Argon2id hash in
 * a 'credential' account row.
 */
export async function seed(
  db: Db,
  demo: { email: string; password: string },
): Promise<{ userId: string; workspaceId: string }> {
  // Better Auth looks emails up in lower case, so store them that way.
  const email = demo.email.toLowerCase();
  // Hash outside the transaction: it is deliberately slow and needs no locks.
  const passwordHash = await hashPassword(demo.password);
  return db.transaction(async (tx) => {
    // Reuse the user if it exists, so its id stays stable across re-seeds.
    const [existing] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(sql`lower(${users.email})`, email.toLowerCase()));
    const [user] = existing
      ? [existing]
      : await tx
          .insert(users)
          .values({ email, displayName: "Demo User" })
          .returning({ id: users.id });
    if (!user) throw new Error("failed to create demo user");
    // Sign-in requires a verified email; the demo address has no real inbox.
    await tx.update(users).set({ emailVerified: true }).where(eq(users.id, user.id));

    // Better Auth's convention for email + password logins: provider 'credential', account id =
    // user id. Replacing the row resets the password on every seed.
    await tx
      .delete(accounts)
      .where(and(eq(accounts.userId, user.id), eq(accounts.providerId, "credential")));
    await tx.insert(accounts).values({
      userId: user.id,
      accountId: user.id,
      providerId: "credential",
      password: passwordHash,
    });

    // Replace the demo workspace (boards and tasks cascade).
    const owned = tx
      .select({ id: memberships.workspaceId })
      .from(memberships)
      .where(and(eq(memberships.userId, user.id), eq(memberships.role, "owner")));
    await tx
      .delete(workspaces)
      .where(and(eq(workspaces.name, DEMO_WORKSPACE_NAME), inArray(workspaces.id, owned)));

    const [workspace] = await tx
      .insert(workspaces)
      .values({ name: DEMO_WORKSPACE_NAME })
      .returning({ id: workspaces.id });
    if (!workspace) throw new Error("failed to create demo workspace");
    await tx
      .insert(memberships)
      .values({ workspaceId: workspace.id, userId: user.id, role: "owner" });

    await insertSampleBoards(tx, { workspaceId: workspace.id, userId: user.id });

    return { userId: user.id, workspaceId: workspace.id };
  });
}

// Run as a script: `pnpm db:seed` or `node dist/seed.js`.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  loadDotEnv();
  // The seed needs only these, not the API's full config (e.g. no AUTH_SECRET).
  const env = z
    .object({
      DATABASE_URL: z.url(),
      DEMO_USER_EMAIL: emailSchema.default("demo@taskplanner.local"),
      DEMO_USER_PASSWORD: passwordSchema,
    })
    .parse(process.env);
  const { db, pool } = createDatabase(env.DATABASE_URL);
  try {
    const result = await seed(db, { email: env.DEMO_USER_EMAIL, password: env.DEMO_USER_PASSWORD });
    console.info(`Seeded demo workspace ${result.workspaceId} for ${env.DEMO_USER_EMAIL}`);
  } finally {
    await pool.end();
  }
}
