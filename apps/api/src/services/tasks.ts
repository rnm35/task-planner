import type { CreateTaskBody, DueDateRangeQuery, Task, UpdateTaskBody } from "@taskplanner/shared";
import type { Db } from "../db/client";
import { NotFoundError } from "../errors";
import type { Actor } from "../http/actor";
import { findBoardWithRole, lockBoard } from "../repositories/boards";
import * as tasksRepo from "../repositories/tasks";
import { findMembership } from "../repositories/workspaces";
import { authorize } from "./authz";
import { toTaskDto } from "./mappers";
import { isColumnChange, planTaskUpdate, positionAfter } from "./task-rules";

export class TaskService {
  constructor(private readonly db: Db) {}

  async listForBoard(actor: Actor, boardId: string): Promise<Task[]> {
    authorize(await findBoardWithRole(this.db, boardId, actor.userId), "read", "Board");
    const rows = await tasksRepo.listTasksForBoard(this.db, boardId);
    return rows.map(toTaskDto);
  }

  /** Calendar view: tasks due in a date range across every board in the workspace. */
  async listDue(actor: Actor, workspaceId: string, range: DueDateRangeQuery): Promise<Task[]> {
    authorize(await findMembership(this.db, workspaceId, actor.userId), "read", "Workspace");
    const rows = await tasksRepo.listTasksDueInWorkspace(
      this.db,
      workspaceId,
      range.dueFrom,
      range.dueTo,
    );
    return rows.map(toTaskDto);
  }

  async get(actor: Actor, taskId: string): Promise<Task> {
    const task = authorize(
      await tasksRepo.findTaskWithRole(this.db, taskId, actor.userId),
      "read",
      "Task",
    );
    return toTaskDto(task);
  }

  /**
   * Appends a task to the end of its status column. The board row lock serialises concurrent
   * appends on the same board, so each one sees the previous one's position (see lockBoard).
   * The board not existing and the caller not being a member both surface as 404 (the
   * original inserted rows pointing at non-existent boards).
   */
  async create(actor: Actor, boardId: string, body: CreateTaskBody): Promise<Task> {
    return this.db.transaction(async (tx) => {
      const board = await findBoardWithRole(tx, boardId, actor.userId, { forUpdate: true });
      authorize(board, "write", "Board");
      const last = await tasksRepo.lastPositionInColumn(tx, boardId, body.status);
      const row = await tasksRepo.insertTask(tx, {
        boardId,
        title: body.title,
        description: body.description,
        status: body.status,
        priority: body.priority,
        dueDate: body.dueDate,
        position: positionAfter(last),
        createdBy: actor.userId,
      });
      return toTaskDto(row);
    });
  }

  /** Partial update (PATCH): only fields present in `patch` change. */
  async update(actor: Actor, taskId: string, patch: UpdateTaskBody): Promise<Task> {
    return this.db.transaction(async (tx) => {
      const current = authorize(
        await tasksRepo.findTaskWithRole(tx, taskId, actor.userId),
        "write",
        "Task",
      );
      let lastInTarget: string | null = null;
      if (isColumnChange(current, patch) && patch.status) {
        await lockBoard(tx, current.boardId);
        lastInTarget = await tasksRepo.lastPositionInColumn(tx, current.boardId, patch.status);
      }
      const row = await tasksRepo.updateTask(
        tx,
        taskId,
        planTaskUpdate(current, patch, lastInTarget),
      );
      if (!row) throw new NotFoundError("Task");
      return toTaskDto(row);
    });
  }

  async delete(actor: Actor, taskId: string): Promise<void> {
    authorize(await tasksRepo.findTaskWithRole(this.db, taskId, actor.userId), "write", "Task");
    await tasksRepo.deleteTask(this.db, taskId);
  }
}
