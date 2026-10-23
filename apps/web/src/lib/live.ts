import {
  boardEventSchema,
  LIVE_CLOSE_CODES,
  type BoardEvent,
  type Task,
  type MemberList,
  type TaskList,
  type Viewer,
} from "@taskplanner/shared";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { BASE_URL } from "./api";
import { prependActivity, type ActivityPages } from "./activity";
import { removeComment, upsertComment, type CommentPages } from "./comments";
import { queryKeys } from "./queries";
import { compareBoardOrder } from "./tasks";

/*
 * Live board updates. While a board is open, the page keeps a WebSocket to
 * /api/v1/boards/:id/live and applies each event to the TanStack Query cache, so other people's
 * changes appear without a refetch. Events carry full state, so applying one is idempotent; a
 * task's `version` decides which copy is newer.
 */

/** The board's task list after an event (pure; the hook below writes it to the cache). */
export function applyEventToTasks(tasks: readonly Task[], event: BoardEvent): Task[] {
  switch (event.type) {
    case "task.upserted": {
      const current = tasks.find((task) => task.id === event.task.id);
      // Already have this version or a newer one (e.g. our own change, applied from its response).
      if (current && current.version >= event.task.version) return [...tasks];
      return [...tasks.filter((task) => task.id !== event.task.id), event.task].sort(
        compareBoardOrder,
      );
    }
    case "task.deleted":
      return tasks.filter((task) => task.id !== event.taskId);
    case "board.cleared":
      return [];
    default:
      return [...tasks];
  }
}

/**
 * Whether any of these people is missing from every cached member list (pure; tested). Names
 * of assignees and comment authors come from the member list, so an event naming someone who
 * just joined means the cached list is out of date.
 */
export function mentionsUnknownPeople(
  memberLists: ReadonlyArray<MemberList | undefined>,
  userIds: ReadonlyArray<string | null>,
): boolean {
  const known = new Set(memberLists.flatMap((list) => list?.items.map((m) => m.userId) ?? []));
  return userIds.some((id) => id !== null && !known.has(id));
}

function refreshMembersIfNeeded(queryClient: QueryClient, userIds: Array<string | null>): void {
  const lists = queryClient
    .getQueriesData<MemberList>({ queryKey: queryKeys.allMembers })
    .map(([, data]) => data);
  if (mentionsUnknownPeople(lists, userIds)) {
    void queryClient.invalidateQueries({ queryKey: queryKeys.allMembers });
  }
}

function applyEvent(queryClient: QueryClient, event: BoardEvent): void {
  const tasksKey = queryKeys.boardTasks(event.boardId);
  if (event.type === "task.upserted") refreshMembersIfNeeded(queryClient, [event.task.assigneeId]);
  if (event.type === "comment.upserted") {
    refreshMembersIfNeeded(queryClient, [event.comment.authorId]);
  }
  if (event.type === "activity.added") {
    refreshMembersIfNeeded(queryClient, [event.activity.actorId]);
  }
  switch (event.type) {
    case "task.upserted":
    case "task.deleted":
    case "board.cleared":
      queryClient.setQueryData<TaskList>(tasksKey, (data) =>
        data ? { items: applyEventToTasks(data.items, event) } : data,
      );
      // The calendar shows tasks from every board; let it refetch if it's on screen.
      void queryClient.invalidateQueries({ queryKey: ["tasks", "due"] });
      return;
    case "board.updated":
      queryClient.setQueryData(queryKeys.board(event.boardId), event.board);
      void queryClient.invalidateQueries({ queryKey: queryKeys.boards(event.board.workspaceId) });
      return;
    case "board.deleted":
      // The board query now 404s and the page says so; the sidebar drops the board.
      void queryClient.invalidateQueries({ queryKey: queryKeys.board(event.boardId) });
      void queryClient.invalidateQueries({ queryKey: ["boards"] });
      return;
    case "resync":
      void queryClient.invalidateQueries({ queryKey: tasksKey });
      void queryClient.invalidateQueries({ queryKey: queryKeys.board(event.boardId) });
      return;
    case "comment.upserted":
      // Only threads someone has open are cached; others load fresh when opened.
      queryClient.setQueryData<CommentPages>(queryKeys.comments(event.comment.taskId), (data) =>
        data ? upsertComment(data, event.comment) : data,
      );
      return;
    case "comment.deleted":
      // The event doesn't say which task; remove it from whichever cached thread has it.
      queryClient.setQueriesData<CommentPages>({ queryKey: queryKeys.allComments }, (data) =>
        data ? removeComment(data, event.commentId) : data,
      );
      return;
    case "activity.added":
      // Only if the panel has loaded the feed; otherwise it loads fresh when opened.
      queryClient.setQueryData<ActivityPages>(queryKeys.activity(event.boardId), (data) =>
        data ? prependActivity(data, event.activity) : data,
      );
      return;
    case "presence":
      return; // not cached data; useBoardLive keeps it in component state
  }
}

/** ws(s)://<host>/api/v1/boards/:id/live, on whichever origin the API is served from. */
function liveUrl(boardId: string): string {
  const url = new URL(`${BASE_URL}/boards/${encodeURIComponent(boardId)}/live`, location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

export type LiveStatus = "connecting" | "live" | "reconnecting" | "offline";

const MAX_RETRY_MS = 30_000;

/**
 * Keeps the board's live connection open while the component is mounted, and reports its state.
 * After a dropped connection it reconnects with exponential backoff (1 s doubling to 30 s, with
 * jitter so a server restart isn't met by every client at the same instant). The server sends a
 * resync on every (re)connect, so changes made while disconnected are fetched then. It doesn't
 * reconnect when the server says the session ended or access is gone: it refetches instead, and
 * the usual 401/404 handling takes over.
 *
 * Also returns who else has the board open (`presence` events); empty while disconnected,
 * since the list can't be trusted then.
 */
export function useBoardLive(boardId: string): { status: LiveStatus; viewers: Viewer[] } {
  const queryClient = useQueryClient();
  // Keyed by board, so switching boards reads "connecting" until the new socket opens.
  const [state, setState] = useState<{ boardId: string; status: LiveStatus; viewers: Viewer[] }>({
    boardId,
    status: "connecting",
    viewers: [],
  });

  useEffect(() => {
    if (!boardId) return;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let stopped = false;
    const setStatus = (status: LiveStatus) =>
      setState((current) => ({
        boardId,
        status,
        viewers: status === "live" && current.boardId === boardId ? current.viewers : [],
      }));

    const connect = () => {
      socket = new WebSocket(liveUrl(boardId));
      socket.onopen = () => {
        attempts = 0;
        setStatus("live");
      };
      socket.onmessage = (message: MessageEvent<string>) => {
        let data: unknown;
        try {
          data = JSON.parse(message.data);
        } catch {
          return;
        }
        const event = boardEventSchema.safeParse(data);
        if (!event.success) return;
        if (event.data.type === "presence") {
          const { viewers } = event.data;
          setState((current) => ({ ...current, boardId, viewers }));
        } else {
          applyEvent(queryClient, event.data);
        }
      };
      socket.onclose = (event) => {
        if (stopped) return;
        if (
          event.code === LIVE_CLOSE_CODES.UNAUTHENTICATED ||
          event.code === LIVE_CLOSE_CODES.NO_ACCESS
        ) {
          setStatus("offline");
          void queryClient.invalidateQueries({ queryKey: queryKeys.me });
          void queryClient.invalidateQueries({ queryKey: queryKeys.board(boardId) });
          return;
        }
        setStatus("reconnecting");
        const backoff = Math.min(MAX_RETRY_MS, 1000 * 2 ** attempts);
        attempts += 1;
        retryTimer = setTimeout(connect, backoff / 2 + Math.random() * (backoff / 2));
      };
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      socket?.close(1000);
    };
  }, [boardId, queryClient]);

  return state.boardId === boardId
    ? { status: state.status, viewers: state.viewers }
    : { status: "connecting", viewers: [] };
}
