import type { BoardEvent } from "@taskplanner/shared";

/** One open board connection, as the hub sees it. */
export interface LiveClient {
  userId: string;
  workspaceId: string;
  send(event: BoardEvent): void;
  /** Re-checks the session and board access; closes the connection if either is gone. */
  revalidate(): Promise<void>;
}

/**
 * The connections open on this API instance, grouped by board ("rooms"). In-memory and
 * per-instance on purpose: cross-instance delivery is Postgres NOTIFY's job (realtime/changes.ts),
 * and each instance only forwards to its own sockets.
 */
export class BoardHub {
  private readonly rooms = new Map<string, Set<LiveClient>>();

  join(boardId: string, client: LiveClient): void {
    let room = this.rooms.get(boardId);
    if (!room) {
      room = new Set();
      this.rooms.set(boardId, room);
    }
    room.add(client);
  }

  leave(boardId: string, client: LiveClient): void {
    const room = this.rooms.get(boardId);
    room?.delete(client);
    if (room?.size === 0) this.rooms.delete(boardId);
  }

  hasRoom(boardId: string): boolean {
    return this.rooms.has(boardId);
  }

  broadcast(boardId: string, event: BoardEvent): void {
    for (const client of this.rooms.get(boardId) ?? []) client.send(event);
  }

  /** Tells every client to refetch (events may have been missed). */
  resyncAll(): void {
    for (const [boardId, room] of this.rooms) {
      for (const client of room) client.send({ type: "resync", boardId });
    }
  }

  /** Re-checks access for one user's connections in a workspace (after a role or membership change). */
  async revalidateUser(workspaceId: string, userId: string): Promise<void> {
    const affected = [...this.rooms.values()].flatMap((room) =>
      [...room].filter((c) => c.userId === userId && c.workspaceId === workspaceId),
    );
    await Promise.all(affected.map((client) => client.revalidate()));
  }

  /** Re-checks access for everyone watching a board (after the board was deleted). */
  async revalidateRoom(boardId: string): Promise<void> {
    await Promise.all([...(this.rooms.get(boardId) ?? [])].map((client) => client.revalidate()));
  }

  get size(): number {
    let total = 0;
    for (const room of this.rooms.values()) total += room.size;
    return total;
  }
}
