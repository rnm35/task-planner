import type { Db } from "../db/client";
import { ActivityService } from "./activity";
import { BoardService } from "./boards";
import { CommentService } from "./comments";
import { TaskService } from "./tasks";
import { WorkspaceService } from "./workspaces";

export interface Services {
  workspaces: WorkspaceService;
  boards: BoardService;
  tasks: TaskService;
  comments: CommentService;
  activity: ActivityService;
}

export function createServices(db: Db, options: { appOrigin: string }): Services {
  return {
    workspaces: new WorkspaceService(db, options.appOrigin),
    boards: new BoardService(db),
    tasks: new TaskService(db),
    comments: new CommentService(db),
    activity: new ActivityService(db),
  };
}
