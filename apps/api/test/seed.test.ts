import type { MeResponse, Task } from "@taskplanner/shared";
import { describe, expect, it } from "vitest";
import { seed } from "../src/db/seed";
import { as, setupIntegration } from "./helpers";

const ctx = setupIntegration();
const DEMO = { email: "Demo@TaskPlanner.local", password: "correct horse battery staple" };

describe("seed", () => {
  it("reproduces the original sample data: 2 boards, 20 tasks", async () => {
    const { userId, workspaceId } = await seed(ctx.database.db, DEMO);
    const api = as(ctx, userId);

    const me = (await api.get("/api/v1/me")).json<MeResponse>();
    expect(me.workspaces).toEqual([{ id: workspaceId, name: "Demo workspace", role: "owner" }]);

    const boards = (await api.get(`/api/v1/workspaces/${workspaceId}/boards`)).json<{
      items: Array<{ id: string; name: string }>;
    }>().items;
    expect(boards.map((b) => b.name)).toEqual(["Web Development Board", "API Building Dashboard"]);

    const web = (await api.get(`/api/v1/boards/${boards[0]!.id}/tasks`)).json<{ items: Task[] }>()
      .items;
    expect(web).toHaveLength(10);
    // Original order within a column is preserved.
    expect(web.filter((t) => t.status === "todo").map((t) => t.title)).toEqual([
      "Design Landing Page",
      "Optimize Database Queries",
      "Implement Task Scheduler",
      "Write Unit Tests",
    ]);
    expect(web.find((t) => t.title === "Design Landing Page")).toMatchObject({
      dueDate: "2024-05-15",
      priority: "medium",
      createdAt: "2024-05-01T05:49:48.000Z",
    });

    const may = await api.get(
      `/api/v1/workspaces/${workspaceId}/tasks?dueFrom=2024-05-01&dueTo=2024-05-31`,
    );
    expect(may.json<{ items: Task[] }>().items).toHaveLength(10);
  });

  it("is re-runnable: replaces the demo workspace and keeps the user's id", async () => {
    const first = await seed(ctx.database.db, DEMO);
    const api = as(ctx, first.userId);
    await api.post(`/api/v1/workspaces/${first.workspaceId}/boards`, { name: "Scratch" });

    const second = await seed(ctx.database.db, DEMO);
    expect(second.userId).toBe(first.userId);
    const me = (await api.get("/api/v1/me")).json<MeResponse>();
    expect(me.workspaces.map((w) => w.id)).toEqual([second.workspaceId]);
    const boards = (await api.get(`/api/v1/workspaces/${second.workspaceId}/boards`)).json<{
      items: unknown[];
    }>().items;
    expect(boards).toHaveLength(2);
  });
});
