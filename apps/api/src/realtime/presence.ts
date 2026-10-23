import { randomUUID } from "node:crypto";
import type { Viewer } from "@taskplanner/shared";
import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../db/client";
import {
  addPresence,
  deleteStalePresence,
  listViewers,
  removeInstancePresence,
  removePresence,
  touchPresence,
} from "../repositories/presence";
import { notifyChange } from "./changes";

/*
 * Presence: who has a board open right now.
 *
 * Each open live connection is a row in `board_presence`, written in the same transaction as a
 * "presence" NOTIFY, so every instance re-announces that board's viewers to its clients (the same
 * path as other changes, see listener.ts). Keeping it in Postgres rather than in each process's
 * memory means all instances agree on the list without a second piece of infrastructure (Redis).
 *
 * The hard case is an instance that dies without saying goodbye: its rows would show people as
 * viewing forever. So every instance refreshes `last_seen_at` on its own rows every heartbeat,
 * rows not refreshed for three heartbeats are ignored when listing viewers, and each heartbeat
 * also deletes such stale rows (from any instance) and re-announces the boards they were on.
 * A clean shutdown deletes this instance's rows straight away.
 *
 * Cost: one INSERT and one DELETE per connection, plus one UPDATE per instance per heartbeat
 * (for all its connections at once), not one per connection.
 */
export class PresenceTracker {
  readonly instanceId = randomUUID();
  /** How old a row may get before it counts as gone. */
  readonly staleSeconds: number;
  private timer: NodeJS.Timeout | null = null;
  private readonly pending = new Set<Promise<unknown>>();

  constructor(
    private readonly db: Db,
    private readonly log: FastifyBaseLogger,
    private readonly heartbeatMs: number,
  ) {
    this.staleSeconds = (heartbeatMs * 3) / 1000;
  }

  start(): void {
    this.timer = setInterval(() => void this.heartbeat(), this.heartbeatMs);
  }

  /** Stops the heartbeat and removes this instance's rows (graceful shutdown). */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await Promise.allSettled([...this.pending]);
    try {
      await this.db.transaction(async (tx) => {
        for (const boardId of await removeInstancePresence(tx, this.instanceId)) {
          await notifyChange(tx, { kind: "presence", boardId });
        }
      });
    } catch (error) {
      this.log.warn({ err: error }, "couldn't remove presence rows on shutdown");
    }
  }

  /** Records a new viewer; returns the connection id to pass to `leave`. */
  join(boardId: string, userId: string): Promise<string> {
    const connectionId = randomUUID();
    return this.track(
      this.db.transaction(async (tx) => {
        await addPresence(tx, { connectionId, boardId, userId, instanceId: this.instanceId });
        await notifyChange(tx, { kind: "presence", boardId });
        return connectionId;
      }),
    );
  }

  leave(connectionId: string): Promise<void> {
    return this.track(
      this.db.transaction(async (tx) => {
        const boardId = await removePresence(tx, connectionId);
        if (boardId) await notifyChange(tx, { kind: "presence", boardId });
      }),
    );
  }

  viewers(boardId: string): Promise<Viewer[]> {
    return listViewers(this.db, boardId, this.staleSeconds);
  }

  /** Refreshes this instance's rows, then clears out rows no instance is refreshing. */
  async heartbeat(): Promise<void> {
    try {
      await touchPresence(this.db, this.instanceId);
      await this.db.transaction(async (tx) => {
        for (const boardId of await deleteStalePresence(tx, this.staleSeconds)) {
          await notifyChange(tx, { kind: "presence", boardId });
        }
      });
    } catch (error) {
      this.log.warn({ err: error }, "presence heartbeat failed");
    }
  }

  /** Keeps track of in-flight writes so shutdown can wait for them before the pool closes. */
  private track<T>(promise: Promise<T>): Promise<T> {
    this.pending.add(promise);
    void promise.finally(() => this.pending.delete(promise)).catch(() => undefined);
    return promise;
  }
}
