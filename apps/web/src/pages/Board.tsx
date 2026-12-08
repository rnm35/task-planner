import { roleCan, TASK_STATUSES, type TaskStatus } from "@taskplanner/shared";
import { Filter } from "lucide-react";
import { useEffect, useState } from "react";
import { useParams } from "react-router";
import AddTaskDialog from "@/components/custom/add-task-dialog";
import AppHeader from "@/components/custom/app-header";
import BoardActions from "@/components/custom/board-actions";
import BoardActivity from "@/components/custom/board-activity";
import BoardColumns from "@/components/custom/board-columns";
import BoardViewers from "@/components/custom/board-viewers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ApiError, errorMessage } from "@/lib/api";
import { useBoardLive, type LiveStatus } from "@/lib/live";
import { useBoard, useBoardTasks, useWorkspaceRole } from "@/lib/queries";
import { selectWorkspace } from "@/lib/workspace-selection";
import { groupByStatus, sortByPriority, STATUS_LABELS, type PrioritySort } from "@/lib/tasks";

const COLUMN_COLOURS: Record<TaskStatus, { dot: string; button: string }> = {
  todo: { dot: "bg-yellow-500", button: "bg-yellow-500 hover:bg-yellow-600" },
  inprogress: { dot: "bg-pink-500", button: "bg-pink-500 hover:bg-pink-600" },
  done: { dot: "bg-green-500", button: "bg-green-500 hover:bg-green-600" },
};

const DEFAULT_SORTS: Record<TaskStatus, PrioritySort> = {
  todo: "board",
  inprogress: "board",
  done: "board",
};

export default function BoardPage() {
  const { boardId = "" } = useParams();
  const board = useBoard(boardId);
  const role = useWorkspaceRole(board.data?.workspaceId);
  const canWrite = role ? roleCan(role, "write") : false;

  // Opening a board (e.g. from a link) switches the sidebar to the workspace it belongs to.
  const workspaceId = board.data?.workspaceId;
  useEffect(() => {
    if (workspaceId) selectWorkspace(workspaceId);
  }, [workspaceId]);
  const tasks = useBoardTasks(boardId);
  // Other people's changes to this board arrive over a WebSocket and update the cache.
  const live = useBoardLive(board.isError ? "" : boardId);
  const [sorts, setSorts] = useState(DEFAULT_SORTS);

  if (board.isError) {
    const notFound = board.error instanceof ApiError && board.error.status === 404;
    return (
      <div className="flex flex-col">
        <AppHeader />
        <p className="p-6 text-muted-foreground">
          {notFound
            ? "This board doesn't exist or you don't have access to it."
            : errorMessage(board.error)}
        </p>
      </div>
    );
  }

  const columns = groupByStatus(tasks.data ?? []);
  const total = tasks.data?.length ?? 0;
  const sorted = TASK_STATUSES.some((status) => sorts[status] !== "board");

  return (
    <div className="flex flex-col">
      <AppHeader title={board.data?.name}>
        <BoardActivity boardId={boardId} />
        {canWrite && <AddTaskDialog boardId={boardId} />}
        {canWrite && board.data && <BoardActions board={board.data} />}
      </AppHeader>

      <main className="flex flex-1 flex-col gap-4 p-4 lg:gap-6 lg:p-6">
        <div className="flex items-center justify-end gap-4">
          <BoardViewers viewers={live.viewers} />
          <LiveIndicator status={live.status} />
        </div>
        <div className="flex items-center gap-3 uppercase">
          {TASK_STATUSES.map((status) => (
            <div key={status} className="flex flex-1 items-center justify-between space-x-2">
              <Badge variant="secondary" className="px-4 py-2">
                <div className={`mr-2 h-4 w-4 rounded-full ${COLUMN_COLOURS[status].dot}`}></div>
                {STATUS_LABELS[status]} ({columns[status].length})
              </Badge>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button className="w-fit bg-transparent hover:bg-transparent">
                    <Badge
                      className={`cursor-pointer px-5 py-1 text-white ${COLUMN_COLOURS[status].button}`}
                    >
                      <Filter className="h-5 w-5" />
                      <span className="sr-only">Sort {STATUS_LABELS[status]} by priority</span>
                    </Badge>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-56">
                  <DropdownMenuLabel>Sort by priority</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuRadioGroup
                    value={sorts[status]}
                    onValueChange={(value) =>
                      setSorts((current) => ({ ...current, [status]: value as PrioritySort }))
                    }
                  >
                    <DropdownMenuRadioItem value="board">Board order</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="high_to_low">High to Low</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="low_to_high">Low to High</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ))}
        </div>

        {tasks.isError && <p className="text-destructive-text">{errorMessage(tasks.error)}</p>}

        {tasks.isSuccess && total > 0 && (
          <>
            {canWrite && sorted && (
              <p className="text-sm text-muted-foreground">
                Drag and drop is off while a column is sorted by priority. Choose &ldquo;Board
                order&rdquo; to rearrange tasks.
              </p>
            )}
            <BoardColumns
              boardId={boardId}
              tasks={tasks.data}
              canWrite={canWrite}
              draggable={canWrite && !sorted}
              renderColumn={(status, columnTasks) => sortByPriority(columnTasks, sorts[status])}
            />
          </>
        )}

        {tasks.isSuccess && total === 0 && (
          <div className="my-16 flex flex-col items-center gap-1 space-y-3 text-center">
            <h3 className="text-2xl font-bold tracking-tight">No tasks yet</h3>
            <p className="text-sm text-muted-foreground">
              {canWrite
                ? "Add tasks to this board with the button below."
                : "You have view-only access to this workspace."}
            </p>
            {canWrite && <AddTaskDialog boardId={boardId} />}
          </div>
        )}
      </main>
    </div>
  );
}

const LIVE_LABELS: Record<LiveStatus, { text: string; dot: string }> = {
  connecting: { text: "Connecting…", dot: "bg-muted-foreground" },
  live: { text: "Live", dot: "bg-green-500" },
  reconnecting: { text: "Reconnecting… changes by others may be delayed", dot: "bg-amber-500" },
  paused: { text: "Paused while this tab is in the background", dot: "bg-muted-foreground" },
  offline: { text: "Not receiving live updates", dot: "bg-destructive" },
};

/** Whether other people's changes are arriving live. Announced politely to screen readers. */
function LiveIndicator({ status }: { status: LiveStatus }) {
  const { text, dot } = LIVE_LABELS[status];
  return (
    <p
      role="status"
      aria-live="polite"
      className="flex items-center gap-2 text-xs text-muted-foreground"
    >
      <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
      {text}
    </p>
  );
}
