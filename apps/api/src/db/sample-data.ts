import type { TaskPriority, TaskStatus } from "@taskplanner/shared";
import { generateNKeysBetween } from "fractional-indexing";
import type { DbOrTx } from "./client";
import { boards, tasks } from "./schema";

/*
 * Sample boards: the data from the original taskplannerdb.sql (2 boards, 20 tasks). The local
 * seed (db/seed.ts) and every "Try the demo" account (auth/demo.ts) start from it.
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

/** The first due date in the sample data; demo accounts shift every date so this one is today. */
const FIRST_DUE_DATE = "2024-05-15";

/**
 * Adds the sample boards and tasks to a workspace. With `today`, due dates move so the sample
 * starts today (keeping their spacing) and timestamps are now, so a demo doesn't look two years
 * stale; without it, the original dates are kept.
 */
export async function insertSampleBoards(
  db: DbOrTx,
  target: { workspaceId: string; userId: string; today?: string },
): Promise<void> {
  const shift = target.today ? daysBetween(FIRST_DUE_DATE, target.today) : 0;
  const now = new Date();
  for (const sample of SEED_BOARDS) {
    const createdAt = target.today ? now : sample.createdAt;
    const [board] = await db
      .insert(boards)
      .values({
        workspaceId: target.workspaceId,
        name: sample.name,
        createdBy: target.userId,
        createdAt,
        updatedAt: createdAt,
      })
      .returning({ id: boards.id });
    if (!board) throw new Error("failed to create board");

    // Keep the original order within each column by giving each column consecutive keys.
    const rows: Array<typeof tasks.$inferInsert> = [];
    for (const status of ["todo", "inprogress", "done"] as const) {
      const column = sample.tasks.filter((task) => task.status === status);
      const keys = generateNKeysBetween(null, null, column.length);
      column.forEach((task, i) => {
        const position = keys[i];
        if (!position) throw new Error("fractional-indexing returned too few keys");
        rows.push({
          ...task,
          dueDate: addDays(task.dueDate, shift),
          // Work in progress belongs to someone; the sample shows assignment that way.
          assigneeId: task.status === "inprogress" ? target.userId : null,
          boardId: board.id,
          position,
          createdBy: target.userId,
          createdAt,
          updatedAt: createdAt,
        });
      });
    }
    await db.insert(tasks).values(rows);
  }
}

/*
 * Calendar-date arithmetic on "YYYY-MM-DD" strings, done in UTC on purpose: a UTC day is always
 * exactly 24 hours (no daylight-saving surprises), and the result is just a date.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

function utcMidnight(date: string): number {
  const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((utcMidnight(to) - utcMidnight(from)) / DAY_MS);
}

export function addDays(date: string, days: number): string {
  return new Date(utcMidnight(date) + days * DAY_MS).toISOString().slice(0, 10);
}
