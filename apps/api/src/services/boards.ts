import type { Board, CreateBoardBody, UpdateBoardBody } from "@taskplanner/shared";
import type { Db } from "../db/client";
import { NotFoundError } from "../errors";
import type { Actor } from "../http/actor";
import * as boardsRepo from "../repositories/boards";
import { deleteTasksForBoard } from "../repositories/tasks";
import { findMembership } from "../repositories/workspaces";
import { notifyChange } from "../realtime/changes";
import { recordActivity } from "./activity";
import { authorize } from "./authz";
import { toBoardDto } from "./mappers";

/**
 * Board use cases. Every method starts by loading the target together with the caller's role and
 * passing it through `authorize`, so there is no code path that touches a board without an
 * authorisation decision.
 */
export class BoardService {
  constructor(private readonly db: Db) {}

  async list(actor: Actor, workspaceId: string): Promise<Board[]> {
    authorize(await findMembership(this.db, workspaceId, actor.userId), "read", "Workspace");
    const rows = await boardsRepo.listBoards(this.db, workspaceId);
    return rows.map(toBoardDto);
  }

  async create(actor: Actor, workspaceId: string, body: CreateBoardBody): Promise<Board> {
    authorize(await findMembership(this.db, workspaceId, actor.userId), "write", "Workspace");
    const row = await boardsRepo.insertBoard(this.db, {
      workspaceId,
      name: body.name,
      createdBy: actor.userId,
    });
    return toBoardDto(row);
  }

  async get(actor: Actor, boardId: string): Promise<Board> {
    const board = authorize(await this.findWithRole(actor, boardId), "read", "Board");
    return toBoardDto(board);
  }

  // Writes run in a transaction with their change notification, which Postgres delivers to
  // live clients only on commit (see realtime/changes.ts).

  async rename(actor: Actor, boardId: string, body: UpdateBoardBody): Promise<Board> {
    const before = authorize(await this.findWithRole(actor, boardId), "write", "Board");
    return this.db.transaction(async (tx) => {
      const row = await boardsRepo.renameBoard(tx, boardId, body.name);
      // Deleted between the check and the update.
      if (!row) throw new NotFoundError("Board");
      await notifyChange(tx, { kind: "board", boardId });
      if (row.name !== before.name) {
        await recordActivity(tx, {
          boardId,
          actorId: actor.userId,
          taskId: null,
          change: { kind: "board.renamed", data: { from: before.name, to: row.name } },
        });
      }
      return toBoardDto(row);
    });
  }

  async delete(actor: Actor, boardId: string): Promise<void> {
    authorize(await this.findWithRole(actor, boardId), "write", "Board");
    await this.db.transaction(async (tx) => {
      await boardsRepo.deleteBoard(tx, boardId);
      await notifyChange(tx, { kind: "board-deleted", boardId });
    });
  }

  /** Deletes every task on the board and returns how many were removed. */
  async clear(actor: Actor, boardId: string): Promise<number> {
    authorize(await this.findWithRole(actor, boardId), "write", "Board");
    return this.db.transaction(async (tx) => {
      const deleted = await deleteTasksForBoard(tx, boardId);
      await notifyChange(tx, { kind: "board-cleared", boardId });
      await recordActivity(tx, {
        boardId,
        actorId: actor.userId,
        taskId: null,
        change: { kind: "board.cleared", data: { count: deleted } },
      });
      return deleted;
    });
  }

  private findWithRole(actor: Actor, boardId: string) {
    return boardsRepo.findBoardWithRole(this.db, boardId, actor.userId);
  }
}
