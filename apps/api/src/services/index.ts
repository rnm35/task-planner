import type { Db } from "../db/client";
import { BoardService } from "./boards";
import { TaskService } from "./tasks";
import { WorkspaceService } from "./workspaces";

export interface Services {
  workspaces: WorkspaceService;
  boards: BoardService;
  tasks: TaskService;
}

export function createServices(db: Db): Services {
  return {
    workspaces: new WorkspaceService(db),
    boards: new BoardService(db),
    tasks: new TaskService(db),
  };
}
