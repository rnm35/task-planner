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

export type LiveStatus = "connecting" | "live" | "reconnecting" | "paused" | "offline";

const MAX_RETRY_MS = 30_000;
/**
 * How long a hidden tab keeps its connection. After that it disconnects until shown again: an
 * open socket counts as traffic, so a forgotten background tab would otherwise keep a server
 * replica running (and billed) indefinitely. Long enough that a quick look at another tab
 * doesn't drop and rebuild the connection.
 */
export const HIDDEN_DISCONNECT_MS = 60_000;

/** The parts of a WebSocket the connection uses (a fake one in tests). */
export interface LiveSocket {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((message: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  close(code?: number): void;
}

/** Whether the page is hidden, and a way to hear when that changes (document in the browser). */
export interface Visibility {
  isHidden(): boolean;
  subscribe(listener: () => void): () => void;
}

const documentVisibility: Visibility = {
  isHidden: () => document.visibilityState === "hidden",
  subscribe: (listener) => {
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
};

export interface LiveConnectionOptions {
  url: string;
  createSocket: (url: string) => LiveSocket;
  visibility: Visibility;
  onStatus: (status: LiveStatus) => void;
  onMessage: (data: string) => void;
  /** The server closed with "session ended" or "no access": no reconnecting, refetch instead. */
  onAccessLost: () => void;
}

/**
 * One board's live connection, separate from React so its timing is testable. After a dropped
 * connection it reconnects with exponential backoff (1 s doubling to 30 s, with jitter so a
 * server restart isn't met by every client at the same instant). The server sends a resync on
 * every (re)connect, so changes made while disconnected (dropped, or paused in a hidden tab) are
 * fetched then. Returns a function that closes it for good.
 */
export function startLiveConnection(options: LiveConnectionOptions): () => void {
  const { url, createSocket, visibility, onStatus, onMessage, onAccessLost } = options;
  let socket: LiveSocket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let paused = false;
  let stopped = false;

  const connect = () => {
    const ws = createSocket(url);
    socket = ws;
    // Events from a socket we've since replaced or closed on purpose are ignored, so a close
    // that arrives after resuming can't start a second connection.
    ws.onopen = () => {
      if (socket !== ws) return;
      attempts = 0;
      onStatus("live");
    };
    ws.onmessage = (message) => {
      if (socket === ws && typeof message.data === "string") onMessage(message.data);
    };
    ws.onclose = (event) => {
      if (socket !== ws) return;
      socket = null;
      if (
        event.code === LIVE_CLOSE_CODES.UNAUTHENTICATED ||
        event.code === LIVE_CLOSE_CODES.NO_ACCESS
      ) {
        onStatus("offline");
        onAccessLost();
        return;
      }
      onStatus("reconnecting");
      const backoff = Math.min(MAX_RETRY_MS, 1000 * 2 ** attempts);
      attempts += 1;
      retryTimer = setTimeout(connect, backoff / 2 + Math.random() * (backoff / 2));
    };
  };

  const pause = () => {
    paused = true;
    clearTimeout(retryTimer);
    const ws = socket;
    socket = null;
    ws?.close(1000);
    onStatus("paused");
  };

  const onVisibilityChange = () => {
    if (stopped) return;
    if (visibility.isHidden()) {
      clearTimeout(hiddenTimer);
      hiddenTimer = setTimeout(pause, HIDDEN_DISCONNECT_MS);
    } else {
      clearTimeout(hiddenTimer);
      if (paused) {
        paused = false;
        attempts = 0;
        onStatus("connecting");
        connect();
      }
    }
  };

  const unsubscribe = visibility.subscribe(onVisibilityChange);
  connect();
  if (visibility.isHidden()) onVisibilityChange(); // opened in a background tab

  return () => {
    stopped = true;
    unsubscribe();
    clearTimeout(retryTimer);
    clearTimeout(hiddenTimer);
    const ws = socket;
    socket = null;
    ws?.close(1000);
  };
}

/**
 * Keeps the board's live connection open while the component is mounted (see
 * startLiveConnection), applies its events to the query cache, and reports its state. When the
 * server says the session ended or access is gone it refetches instead of reconnecting, and the
 * usual 401/404 handling takes over.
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
    return startLiveConnection({
      url: liveUrl(boardId),
      createSocket: (url) => new WebSocket(url) as unknown as LiveSocket,
      visibility: documentVisibility,
      onStatus: (status) =>
        setState((current) => ({
          boardId,
          status,
          viewers: status === "live" && current.boardId === boardId ? current.viewers : [],
        })),
      onMessage: (raw) => {
        let data: unknown;
        try {
          data = JSON.parse(raw);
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
      },
      onAccessLost: () => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.me });
        void queryClient.invalidateQueries({ queryKey: queryKeys.board(boardId) });
      },
    });
  }, [boardId, queryClient]);

  return state.boardId === boardId
    ? { status: state.status, viewers: state.viewers }
    : { status: "connecting", viewers: [] };
}
