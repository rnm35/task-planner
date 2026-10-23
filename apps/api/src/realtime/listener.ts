import type { FastifyBaseLogger } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { Db } from "../db/client";
import { findActivity } from "../repositories/activity";
import { findBoard } from "../repositories/boards";
import { toActivityDto } from "../services/activity";
import { findComment } from "../repositories/comments";
import { toCommentDto } from "../services/comments";
import { findTask } from "../repositories/tasks";
import { toBoardDto, toTaskDto } from "../services/mappers";
import { CHANGES_CHANNEL, changeSchema, type Change } from "./changes";
import type { BoardHub } from "./hub";
import type { PresenceTracker } from "./presence";

const MIN_RETRY_MS = 500;
const MAX_RETRY_MS = 30_000;

/**
 * Holds one database connection that LISTENs for change notifications and turns each into a
 * board event for this instance's WebSocket clients.
 *
 * - Order: notifications arrive in commit order and are handled one at a time (a promise
 *   chain), so clients see changes in the order they were committed.
 * - Current state, not history: for a task change the listener loads the task as it is now.
 *   If it changed again meanwhile, clients get the newer state (they keep the higher version);
 *   if it was deleted, they get `task.deleted`.
 * - Only boards someone on this instance is watching cost a query.
 * - If the connection drops, notifications sent meanwhile are lost (NOTIFY isn't durable). The
 *   listener reconnects with exponential backoff and then tells every client to refetch.
 */
export class ChangeListener {
  private client: PoolClient | null = null;
  private queue: Promise<void> = Promise.resolve();
  private stopped = false;
  private retryMs = MIN_RETRY_MS;
  private retryTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly pool: Pool,
    private readonly db: Db,
    private readonly hub: BoardHub,
    private readonly presence: PresenceTracker,
    private readonly log: FastifyBaseLogger,
  ) {}

  /**
   * Connects and starts listening. If the database is down, the API still starts (readiness
   * reports the outage) and the listener keeps retrying in the background.
   */
  async start(): Promise<void> {
    try {
      await this.connect();
    } catch (error) {
      this.log.warn({ err: error }, "realtime listener couldn't connect; retrying");
      this.scheduleReconnect();
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    await this.queue;
    const client = this.client;
    this.client = null;
    if (client) {
      await client.query(`UNLISTEN ${CHANGES_CHANNEL}`).catch(() => undefined);
      client.release();
    }
  }

  /** Resolves once every notification received so far has been handled (used by tests). */
  idle(): Promise<void> {
    return this.queue;
  }

  private async connect(): Promise<void> {
    const client = await this.pool.connect();
    client.on("notification", (message) => {
      if (message.channel === CHANGES_CHANNEL && message.payload) this.enqueue(message.payload);
    });
    client.on("error", (error) => this.lost(client, error));
    client.on("end", () => this.lost(client, new Error("connection ended")));
    await client.query(`LISTEN ${CHANGES_CHANNEL}`);
    this.client = client;
    this.retryMs = MIN_RETRY_MS;
  }

  private lost(client: PoolClient, error: Error): void {
    if (this.client !== client) return;
    this.client = null;
    client.release(error); // passing the error makes the pool discard this connection
    if (this.stopped) return;
    this.log.warn({ err: error }, "realtime listener lost its database connection; reconnecting");
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    this.retryTimer = setTimeout(() => {
      this.connect()
        .then(() => {
          this.log.info("realtime listener reconnected");
          this.hub.resyncAll();
        })
        .catch((error: unknown) => {
          this.log.warn({ err: error }, "realtime listener reconnect failed");
          this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
          if (!this.stopped) this.scheduleReconnect();
        });
    }, this.retryMs);
  }

  private enqueue(payload: string): void {
    this.queue = this.queue
      .then(() => this.handle(payload))
      .catch((error: unknown) => this.log.error({ err: error }, "failed to handle a change"));
  }

  private async handle(payload: string): Promise<void> {
    const parsed = changeSchema.safeParse(JSON.parse(payload));
    if (!parsed.success) {
      this.log.error({ payload }, "ignoring a malformed change notification");
      return;
    }
    await this.dispatch(parsed.data);
  }

  private async dispatch(change: Change): Promise<void> {
    if (change.kind === "access") {
      await this.hub.revalidateUser(change.workspaceId, change.userId);
      return;
    }
    const { boardId } = change;
    if (!this.hub.hasRoom(boardId)) return;

    switch (change.kind) {
      case "task": {
        const row = await findTask(this.db, change.taskId);
        this.hub.broadcast(
          boardId,
          row && row.boardId === boardId
            ? { type: "task.upserted", boardId, task: toTaskDto(row) }
            : { type: "task.deleted", boardId, taskId: change.taskId },
        );
        return;
      }
      case "board": {
        const row = await findBoard(this.db, boardId);
        if (row)
          this.hub.broadcast(boardId, { type: "board.updated", boardId, board: toBoardDto(row) });
        return;
      }
      case "comment": {
        const row = await findComment(this.db, change.commentId);
        if (row) {
          this.hub.broadcast(boardId, {
            type: "comment.upserted",
            boardId,
            comment: toCommentDto(row),
          });
        } else {
          this.hub.broadcast(boardId, {
            type: "comment.deleted",
            boardId,
            commentId: change.commentId,
          });
        }
        return;
      }
      case "activity": {
        const row = await findActivity(this.db, change.activityId);
        if (row) {
          this.hub.broadcast(boardId, {
            type: "activity.added",
            boardId,
            activity: toActivityDto(row),
          });
        }
        return;
      }
      case "presence":
        this.hub.broadcast(boardId, {
          type: "presence",
          boardId,
          viewers: await this.presence.viewers(boardId),
        });
        return;
      case "board-cleared":
        this.hub.broadcast(boardId, { type: "board.cleared", boardId });
        return;
      case "board-deleted":
        this.hub.broadcast(boardId, { type: "board.deleted", boardId });
        // Their access check now fails, which closes the connections.
        await this.hub.revalidateRoom(boardId);
        return;
    }
  }
}
