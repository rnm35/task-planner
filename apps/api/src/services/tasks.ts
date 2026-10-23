import type {
  CreateTaskBody,
  DueDateRangeQuery,
  MoveTaskBody,
  Task,
  TaskStatus,
  UpdateTaskBody,
} from "@taskplanner/shared";
import type { Db, Tx } from "../db/client";
import type { TaskRow } from "../db/schema";
import { AppError, ConflictError } from "../errors";
import type { Actor } from "../http/actor";
import { findBoardWithRole, lockBoard } from "../repositories/boards";
import * as tasksRepo from "../repositories/tasks";
import { findMembership, lockMembershipForAssignment } from "../repositories/workspaces";
import { notifyChange } from "../realtime/changes";
import { authorize } from "./authz";
import { changedTaskFields, recordActivity } from "./activity";
import { toTaskDto } from "./mappers";
import { isColumnChange, planTaskUpdate, positionAfter, positionBetween } from "./task-rules";

/**
 * An assignee must be a member of the task's workspace (checked under a lock; see
 * lockMembershipForAssignment). Null means "unassigned" and always passes.
 */
async function ensureAssignable(tx: Tx, workspaceId: string, assigneeId: string | null) {
  if (assigneeId === null) return;
  if (!(await lockMembershipForAssignment(tx, workspaceId, assigneeId))) {
    throw new AppError(400, "VALIDATION_ERROR", "The assignee must be a member of this workspace", [
      { path: "body.assigneeId", message: "Not a member of this workspace" },
    ]);
  }
}

/** Someone else changed (or deleted) the task since the client read it. */
function staleTask(): ConflictError {
  return new ConflictError(
    "This task was changed by someone else since you opened it. Open it again to see the latest version, then retry.",
  );
}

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
      const { workspaceId } = authorize(board, "write", "Board");
      await ensureAssignable(tx, workspaceId, body.assigneeId);
      const last = await tasksRepo.lastPositionInColumn(tx, boardId, body.status);
      const row = await tasksRepo.insertTask(tx, {
        boardId,
        title: body.title,
        description: body.description,
        status: body.status,
        priority: body.priority,
        dueDate: body.dueDate,
        assigneeId: body.assigneeId,
        position: positionAfter(last),
        createdBy: actor.userId,
      });
      // Delivered to live clients only if this transaction commits (see realtime/changes.ts).
      await notifyChange(tx, { kind: "task", boardId, taskId: row.id });
      await recordActivity(tx, {
        boardId,
        actorId: actor.userId,
        taskId: row.id,
        change: { kind: "task.created", data: { title: row.title, status: row.status } },
      });
      return toTaskDto(row);
    });
  }

  /**
   * Partial update (PATCH): only fields present in `patch` change, and only if the task is still
   * at `patch.version` (409 otherwise; see updateTask in the repository).
   */
  async update(actor: Actor, taskId: string, patch: UpdateTaskBody): Promise<Task> {
    return this.db.transaction(async (tx) => {
      const current = authorize(
        await tasksRepo.findTaskWithRole(tx, taskId, actor.userId),
        "write",
        "Task",
      );
      // Fail fast; the conditional UPDATE below is what makes it safe under concurrency.
      if (current.version !== patch.version) throw staleTask();
      if (patch.assigneeId !== undefined) {
        await ensureAssignable(tx, current.workspaceId, patch.assigneeId);
      }
      let lastInTarget: string | null = null;
      if (isColumnChange(current, patch) && patch.status) {
        await lockBoard(tx, current.boardId);
        lastInTarget = await tasksRepo.lastPositionInColumn(tx, current.boardId, patch.status);
      }
      const row = await tasksRepo.updateTask(
        tx,
        taskId,
        patch.version,
        planTaskUpdate(current, patch, lastInTarget),
      );
      if (!row) throw staleTask();
      await notifyChange(tx, { kind: "task", boardId: current.boardId, taskId });
      await this.logUpdate(tx, actor, current, patch, row.title, row.status);
      return toTaskDto(row);
    });
  }

  /** One entry for a column change and one for other edits (none if nothing really changed). */
  private async logUpdate(
    tx: Tx,
    actor: Actor,
    before: TaskRow,
    patch: UpdateTaskBody,
    title: string,
    status: TaskStatus,
  ) {
    const base = { boardId: before.boardId, actorId: actor.userId, taskId: before.id };
    if (status !== before.status) {
      await recordActivity(tx, {
        ...base,
        change: { kind: "task.moved", data: { title, from: before.status, to: status } },
      });
    }
    const fields = changedTaskFields(before, patch);
    if (fields.length > 0) {
      await recordActivity(tx, {
        ...base,
        change: {
          kind: "task.updated",
          data: {
            title,
            fields,
            ...(fields.includes("assigneeId") && { assigneeId: patch.assigneeId ?? null }),
          },
        },
      });
    }
  }

  /**
   * Drag and drop: moves a task to column `status`, directly after `afterId` (null = top). One row
   * changes: the task gets a fractional key between its new neighbours. The board lock serialises
   * this with other moves and appends on the board, so the neighbours read here are still the
   * neighbours when the key is written, and two drops into the same gap get different keys.
   */
  async move(actor: Actor, taskId: string, body: MoveTaskBody): Promise<Task> {
    if (body.afterId === taskId) {
      throw new AppError(400, "BAD_REQUEST", "A task can't be placed after itself");
    }
    return this.db.transaction(async (tx) => {
      const current = authorize(
        await tasksRepo.findTaskWithRole(tx, taskId, actor.userId),
        "write",
        "Task",
      );
      if (current.version !== body.version) throw staleTask();
      await lockBoard(tx, current.boardId);

      let before: string | null = null;
      if (body.afterId !== null) {
        const anchor = await tasksRepo.findTaskOnBoard(tx, body.afterId, current.boardId);
        // The client's view of the board is out of date (the anchor moved or was deleted).
        if (!anchor || anchor.status !== body.status) {
          throw new ConflictError("The board has changed. Reload it and try again.");
        }
        before = anchor.position;
      }
      const after = await tasksRepo.nextPositionInColumn(
        tx,
        current.boardId,
        body.status,
        before,
        taskId,
      );
      const row = await tasksRepo.updateTask(tx, taskId, body.version, {
        status: body.status,
        position: positionBetween(before, after),
      });
      if (!row) throw staleTask();
      await notifyChange(tx, { kind: "task", boardId: current.boardId, taskId });
      // Reordering within a column isn't logged; changing column is.
      if (row.status !== current.status) {
        await recordActivity(tx, {
          boardId: current.boardId,
          actorId: actor.userId,
          taskId,
          change: {
            kind: "task.moved",
            data: { title: row.title, from: current.status, to: row.status },
          },
        });
      }
      return toTaskDto(row);
    });
  }

  /**
   * Tasks matching `query` in the caller's workspaces (the repository's membership join is the
   * access check), optionally within one workspace or board. For the MCP search tool.
   */
  async search(
    actor: Actor,
    query: string,
    filters: { workspaceId?: string | null; boardId?: string | null },
    limit: number,
  ): Promise<Array<{ task: Task; boardName: string; workspaceId: string }>> {
    const rows = await tasksRepo.searchTasks(this.db, actor.userId, query, filters, limit);
    return rows.map(({ boardName, workspaceId, ...task }) => ({
      task: toTaskDto(task),
      boardName,
      workspaceId,
    }));
  }

  async delete(actor: Actor, taskId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const task = authorize(
        await tasksRepo.findTaskWithRole(tx, taskId, actor.userId),
        "write",
        "Task",
      );
      // Logged before the delete; the entry's task_id then becomes null (ON DELETE SET NULL).
      await recordActivity(tx, {
        boardId: task.boardId,
        actorId: actor.userId,
        taskId,
        change: { kind: "task.deleted", data: { title: task.title } },
      });
      await tasksRepo.deleteTask(tx, taskId);
      await notifyChange(tx, { kind: "task", boardId: task.boardId, taskId });
    });
  }
}
