import { pathToFileURL } from "node:url";
import {
  emailSchema,
  passwordSchema,
  type TaskPriority,
  type TaskStatus,
} from "@taskplanner/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { generateNKeysBetween } from "fractional-indexing";
import { z } from "zod";
import { hashPassword } from "../auth/password";
import { loadDotEnv } from "../config";
import { createDatabase, type Db } from "./client";
import { accounts, boards, memberships, tasks, users, workspaces } from "./schema";

/**
 * The sample data from the original taskplannerdb.sql (2 boards, 20 tasks), owned by a demo user
 * in a demo workspace. Re-running replaces the demo workspace, so it doubles as a "reset demo".
 */
interface SeedTask {
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string;
}

const CREATED_AT = {
  web: new Date("2024-05-01T05:49:48Z"),
  api: new Date("2024-05-01T05:54:23Z"),
};

const SEED_BOARDS: Array<{ name: string; createdAt: Date; tasks: SeedTask[] }> = [
  {
    name: "Web Development Board",
    createdAt: CREATED_AT.web,
    tasks: [
      {
        title: "Design Landing Page",
        description: "Create a modern and responsive landing page design for the website.",
        status: "todo",
        priority: "medium",
        dueDate: "2024-05-15",
      },
      {
        title: "Implement User Authentication",
        description: "Implement user authentication using OAuth for secure access.",
        status: "inprogress",
        priority: "high",
        dueDate: "2024-05-16",
      },
      {
        title: "Write API Documentation",
        description: "Draft comprehensive documentation for the RESTful API endpoints.",
        status: "done",
        priority: "low",
        dueDate: "2024-05-17",
      },
      {
        title: "Optimize Database Queries",
        description: "Improve SQL queries to optimize database performance.",
        status: "todo",
        priority: "medium",
        dueDate: "2024-05-18",
      },
      {
        title: "Refactor CSS Stylesheets",
        description: "Refactor and organize CSS stylesheets for better maintainability.",
        status: "inprogress",
        priority: "medium",
        dueDate: "2024-05-19",
      },
      {
        title: "Deploy Testing Environment",
        description: "Set up a staging environment for testing new features and fixes.",
        status: "done",
        priority: "high",
        dueDate: "2024-05-20",
      },
      {
        title: "Implement Task Scheduler",
        description: "Integrate a task scheduler to automate routine background tasks.",
        status: "todo",
        priority: "low",
        dueDate: "2024-05-21",
      },
      {
        title: "Enhance User Profile Page",
        description: "Add new features and improve UI/UX of the user profile page.",
        status: "inprogress",
        priority: "medium",
        dueDate: "2024-05-22",
      },
      {
        title: "Perform Security Audit",
        description: "Conduct a comprehensive security audit to identify vulnerabilities.",
        status: "done",
        priority: "high",
        dueDate: "2024-05-23",
      },
      {
        title: "Write Unit Tests",
        description: "Develop unit tests to ensure code quality and prevent regressions.",
        status: "todo",
        priority: "medium",
        dueDate: "2024-05-24",
      },
    ],
  },
  {
    name: "API Building Dashboard",
    createdAt: CREATED_AT.api,
    tasks: [
      {
        title: "Define API Endpoints",
        description: "Define RESTful endpoints for the API according to project requirements.",
        status: "todo",
        priority: "medium",
        dueDate: "2024-06-15",
      },
      {
        title: "Implement Authentication Middleware",
        description: "Implement middleware for authentication and authorization.",
        status: "inprogress",
        priority: "high",
        dueDate: "2024-06-16",
      },
      {
        title: "Write API Documentation",
        description: "Create clear and detailed documentation for the API usage and endpoints.",
        status: "done",
        priority: "low",
        dueDate: "2024-06-17",
      },
      {
        title: "Optimize Database Queries",
        description: "Optimize SQL queries for improved performance and scalability.",
        status: "todo",
        priority: "medium",
        dueDate: "2024-06-18",
      },
      {
        title: "Test API Endpoints",
        description: "Write and execute test cases to validate API functionality and responses.",
        status: "inprogress",
        priority: "medium",
        dueDate: "2024-06-19",
      },
      {
        title: "Implement Rate Limiting",
        description: "Implement rate limiting to prevent abuse and ensure fair usage of the API.",
        status: "done",
        priority: "high",
        dueDate: "2024-06-20",
      },
      {
        title: "Integrate Logging",
        description: "Integrate logging mechanisms to track API usage and errors.",
        status: "todo",
        priority: "low",
        dueDate: "2024-06-21",
      },
      {
        title: "Enhance Error Handling",
        description: "Improve error handling to provide meaningful error responses.",
        status: "inprogress",
        priority: "medium",
        dueDate: "2024-06-22",
      },
      {
        title: "Implement API Versioning",
        description: "Implement versioning to manage changes and backward compatibility.",
        status: "done",
        priority: "high",
        dueDate: "2024-06-23",
      },
      {
        title: "Perform Security Audit",
        description: "Conduct a security audit to identify and address potential vulnerabilities.",
        status: "todo",
        priority: "medium",
        dueDate: "2024-06-24",
      },
    ],
  },
];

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

    for (const seedBoard of SEED_BOARDS) {
      const [board] = await tx
        .insert(boards)
        .values({
          workspaceId: workspace.id,
          name: seedBoard.name,
          createdBy: user.id,
          createdAt: seedBoard.createdAt,
          updatedAt: seedBoard.createdAt,
        })
        .returning({ id: boards.id });
      if (!board) throw new Error("failed to create board");

      // Keep the original order within each column by giving each column consecutive keys.
      const rows: Array<typeof tasks.$inferInsert> = [];
      for (const status of ["todo", "inprogress", "done"] as const) {
        const column = seedBoard.tasks.filter((task) => task.status === status);
        const keys = generateNKeysBetween(null, null, column.length);
        column.forEach((task, i) => {
          const position = keys[i];
          if (!position) throw new Error("fractional-indexing returned too few keys");
          rows.push({
            ...task,
            boardId: board.id,
            position,
            createdBy: user.id,
            createdAt: seedBoard.createdAt,
            updatedAt: seedBoard.createdAt,
          });
        });
      }
      await tx.insert(tasks).values(rows);
    }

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
