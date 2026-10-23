import type { Board, Task } from "@taskplanner/shared";
import type { BoardRow, TaskRow } from "../db/schema";

/*
 * Database rows → wire DTOs. Keeping this explicit (rather than returning rows directly) means a
 * new column never leaks into the API by accident, and timestamps are always ISO-8601 UTC.
 */

export function toBoardDto(row: BoardRow): Board {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toTaskDto(row: TaskRow): Task {
  return {
    id: row.id,
    boardId: row.boardId,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    dueDate: row.dueDate,
    position: row.position,
    version: row.version,
    assigneeId: row.assigneeId,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
