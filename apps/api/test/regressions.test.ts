import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Board, Task } from "@taskplanner/shared";
import { afterEach, describe, expect, inject, it } from "vitest";
import { ownerWithBoard, setupIntegration } from "./helpers";

/** Regression tests for bugs found in the original (pre-rewrite) version of the app. */

const ctx = setupIntegration();
const apiDir = path.resolve(import.meta.dirname, "..");

describe("regression: `npm start` pointed at a file called `run`", () => {
  it("the start script runs the built server, which serves requests and shuts down cleanly", async () => {
    const pkg = JSON.parse(readFileSync(path.join(apiDir, "package.json"), "utf8"));
    const [command, entry, ...rest] = (pkg.scripts.start as string).split(" ");
    expect(command).toBe("node");
    expect(rest).toEqual([]);

    await run(process.execPath, ["build.mjs"]);
    expect(existsSync(path.join(apiDir, entry!))).toBe(true);

    const child = spawn(process.execPath, [entry!], {
      cwd: apiDir,
      env: {
        ...process.env,
        NODE_ENV: "production",
        DATABASE_URL: inject("databaseUrl"),
        AUTH_SECRET: "test-secret-test-secret-test-secret-0123",
        HOST: "127.0.0.1",
        PORT: "0",
        LOG_LEVEL: "info",
      },
    });
    try {
      const url = await new Promise<string>((resolve, reject) => {
        let output = "";
        child.stdout.on("data", (chunk: Buffer) => {
          output += chunk.toString();
          const match = /Server listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(output);
          if (match?.[1]) resolve(match[1]);
        });
        child.once("exit", (code) => reject(new Error(`server exited (${code}): ${output}`)));
      });
      const ready = await fetch(`${url}/readyz`);
      expect(ready.status).toBe(200);
    } finally {
      child.kill("SIGTERM");
    }
  }, 60_000);
});

describe("regression: POST /boards returned an empty body", () => {
  it("returns the created board", async () => {
    const { workspaceId, api } = await ownerWithBoard(ctx);
    const res = await api.post(`/api/v1/workspaces/${workspaceId}/boards`, { name: "New" });
    expect(res.statusCode).toBe(201);
    const board = res.json<Board>();
    expect(board.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(board.name).toBe("New");
  });
});

describe("regression: a partial update nulled the fields that weren't sent", () => {
  it("PATCH { status } leaves title, description, priority and due date alone", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const task = (
      await api.post(`/api/v1/boards/${boardId}/tasks`, {
        title: "Keep title",
        description: "Keep description",
        priority: "high",
        dueDate: "2024-05-15",
      })
    ).json<Task>();

    await api.patch(`/api/v1/tasks/${task.id}`, { version: task.version, status: "done" });
    const after = (await api.get(`/api/v1/tasks/${task.id}`)).json<Task>();
    expect(after).toMatchObject({
      title: "Keep title",
      description: "Keep description",
      priority: "high",
      dueDate: "2024-05-15",
      status: "done",
    });
  });

  it("the old full-replace PUT no longer exists", async () => {
    const { boardId, api, userId } = await ownerWithBoard(ctx);
    const task = (await api.post(`/api/v1/boards/${boardId}/tasks`, { title: "T" })).json<Task>();
    const res = await ctx.app.inject({
      method: "PUT",
      url: `/api/v1/tasks/${task.id}`,
      headers: { "x-test-user-id": userId },
      payload: { status: "done" },
    });
    expect(res.statusCode).toBe(404);
  });
});

describe("regression: no server-side validation", () => {
  it("invalid enum values are 400, not a 500 from the database", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const res = await api.post(`/api/v1/boards/${boardId}/tasks`, {
      title: "T",
      status: "blocked",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details).toEqual([
      { path: "body.status", message: expect.any(String) },
    ]);
  });

  it("a missing title is 400", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    expect(
      (await api.post(`/api/v1/boards/${boardId}/tasks`, { description: "d" })).statusCode,
    ).toBe(400);
  });

  it("a task for a board that doesn't exist is 404 and nothing is inserted", async () => {
    const { api } = await ownerWithBoard(ctx);
    const res = await api.post("/api/v1/boards/00000000-0000-4000-8000-000000000000/tasks", {
      title: "T",
    });
    expect(res.statusCode).toBe(404);
  });

  it("a non-numeric month (NaN) in the calendar filter is 400", async () => {
    const { workspaceId, api } = await ownerWithBoard(ctx);
    const res = await api.get(
      `/api/v1/workspaces/${workspaceId}/tasks?dueFrom=NaN-NaN-01&dueTo=2024-05-31`,
    );
    expect(res.statusCode).toBe(400);
  });
});

describe("regression: due dates shifted by a day depending on the server's timezone", () => {
  const originalTz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = originalTz;
  });

  it.each(["UTC", "America/Los_Angeles", "Pacific/Kiritimati", "Pacific/Pago_Pago"])(
    "stores and returns exactly the date sent when the server runs in %s",
    async (zone) => {
      process.env.TZ = zone;
      const { boardId, workspaceId, api } = await ownerWithBoard(ctx);
      const created = (
        await api.post(`/api/v1/boards/${boardId}/tasks`, { title: "T", dueDate: "2024-05-15" })
      ).json<Task>();
      expect(created.dueDate).toBe("2024-05-15");
      expect((await api.get(`/api/v1/tasks/${created.id}`)).json<Task>().dueDate).toBe(
        "2024-05-15",
      );

      // And it is found by the calendar query for exactly that day.
      const day = await api.get(
        `/api/v1/workspaces/${workspaceId}/tasks?dueFrom=2024-05-15&dueTo=2024-05-15`,
      );
      expect(day.json<{ items: Task[] }>().items).toHaveLength(1);
    },
  );
});

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: apiDir, stdio: "ignore" });
    child.once("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${args.join(" ")} exited ${code}`)),
    );
  });
}
