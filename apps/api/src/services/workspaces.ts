import type { MeResponse } from "@taskplanner/shared";
import type { Db } from "../db/client";
import { UnauthenticatedError } from "../errors";
import type { Actor } from "../http/actor";
import { findUser, listWorkspacesForUser } from "../repositories/workspaces";

export class WorkspaceService {
  constructor(private readonly db: Db) {}

  /** The caller and the workspaces they belong to (with their role in each). */
  async getMe(actor: Actor): Promise<MeResponse> {
    const user = await findUser(this.db, actor.userId);
    // The actor resolver found this user moments ago; it can only vanish if deleted concurrently.
    if (!user) throw new UnauthenticatedError();
    const workspaces = await listWorkspacesForUser(this.db, actor.userId);
    return { user, workspaces };
  }
}
