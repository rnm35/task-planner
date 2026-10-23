import {
  roleCan,
  type DueDateRangeQuery,
  type Task,
  type TaskList,
  type TaskStatus,
  type InviteRole,
  type WorkspaceAction,
  type WorkspaceRole,
} from "@taskplanner/shared";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { api, ApiError } from "./api";
import { removeComment, upsertComment, type CommentPages } from "./comments";
import { applyMove } from "./tasks";
import { getSelectedWorkspaceId, subscribeToWorkspaceSelection } from "./workspace-selection";

/*
 * Query keys are hierarchical so invalidation can be coarse where that's simplest: any task
 * change invalidates everything under ["tasks"] (the board view and the calendar), because a
 * status or due-date change can move a task between both.
 */
export const queryKeys = {
  me: ["me"] as const,
  boards: (workspaceId: string) => ["boards", workspaceId] as const,
  allMembers: ["members"] as const,
  members: (workspaceId: string) => ["members", workspaceId] as const,
  invites: (workspaceId: string) => ["invites", workspaceId] as const,
  board: (boardId: string) => ["board", boardId] as const,
  allTasks: ["tasks"] as const,
  // Not under ["tasks"]: a task change shouldn't refetch every open comment thread.
  allComments: ["comments"] as const,
  comments: (taskId: string) => ["comments", taskId] as const,
  activity: (boardId: string) => ["activity", boardId] as const,
  boardTasks: (boardId: string) => ["tasks", "board", boardId] as const,
  dueTasks: (workspaceId: string, range: DueDateRangeQuery) =>
    ["tasks", "due", workspaceId, range.dueFrom, range.dueTo] as const,
};

/** Your personal access tokens (for the MCP server). */
export function useTokens() {
  return useQuery({ queryKey: ["tokens"], queryFn: api.listTokens, select: (data) => data.items });
}

export function useTokenMutations() {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["tokens"] });
  return {
    create: useMutation({ mutationFn: api.createToken, onSuccess: refresh }),
    revoke: useMutation({ mutationFn: api.revokeToken, onSuccess: refresh }),
  };
}

/** Optional server features (e.g. AI). They don't change while the app runs. */
export function useFeatures() {
  return useQuery({ queryKey: ["features"], queryFn: api.features, staleTime: Infinity });
}

export function useMe() {
  return useQuery({ queryKey: queryKeys.me, queryFn: api.me, staleTime: 5 * 60_000 });
}

/**
 * The workspace the UI is working in: the one picked in the switcher if the user still belongs
 * to it, otherwise their first. `can(action)` mirrors the server's role rules for showing or
 * hiding controls; the server still enforces them on every request.
 */
export function useCurrentWorkspace() {
  const me = useMe();
  const selectedId = useSyncExternalStore(subscribeToWorkspaceSelection, getSelectedWorkspaceId);
  const workspaces = me.data?.workspaces ?? [];
  const workspace = workspaces.find((w) => w.id === selectedId) ?? workspaces[0];
  return {
    workspace,
    workspaces,
    can: (action: WorkspaceAction) => (workspace ? roleCan(workspace.role, action) : false),
    isSuccess: me.isSuccess,
    isError: me.isError,
    error: me.error,
  };
}

/** The caller's role in a given workspace (e.g. the one a board belongs to), if a member. */
export function useWorkspaceRole(workspaceId: string | undefined): WorkspaceRole | undefined {
  const me = useMe();
  return me.data?.workspaces.find((w) => w.id === workspaceId)?.role;
}

export function useMembers(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.members(workspaceId),
    queryFn: () => api.listMembers(workspaceId),
    select: (data) => data.items,
    enabled: enabled && Boolean(workspaceId),
  });
}

/**
 * Members of the workspace being viewed (a board page selects its board's workspace): the
 * people a task can be assigned to, and where assignee names come from.
 */
export function useWorkspaceMembers() {
  const workspaceId = useCurrentWorkspace().workspace?.id ?? "";
  return useMembers(workspaceId).data ?? [];
}

export function useInvites(workspaceId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.invites(workspaceId),
    queryFn: () => api.listInvites(workspaceId),
    enabled,
    select: (data) => data.items,
  });
}

/** Workspace, membership and invite changes; each refreshes what it can have changed. */
export function useWorkspaceMutations(workspaceId: string) {
  const queryClient = useQueryClient();
  const refresh = (...keys: Array<readonly unknown[]>) =>
    Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  return {
    rename: useMutation({
      mutationFn: (name: string) => api.renameWorkspace(workspaceId, name),
      onSuccess: () => refresh(queryKeys.me),
    }),
    remove: useMutation({
      mutationFn: () => api.deleteWorkspace(workspaceId),
      onSuccess: () => refresh(queryKeys.me),
    }),
    changeRole: useMutation({
      mutationFn: (vars: { userId: string; role: WorkspaceRole }) =>
        api.changeRole(workspaceId, vars.userId, vars.role),
      onSuccess: () => refresh(queryKeys.members(workspaceId), queryKeys.me),
    }),
    removeMember: useMutation({
      mutationFn: (userId: string) => api.removeMember(workspaceId, userId),
      onSuccess: () => refresh(queryKeys.members(workspaceId), queryKeys.me),
    }),
    createInvite: useMutation({
      mutationFn: (role: InviteRole) => api.createInvite(workspaceId, { role }),
      onSuccess: () => refresh(queryKeys.invites(workspaceId)),
    }),
    revokeInvite: useMutation({
      mutationFn: (inviteId: string) => api.revokeInvite(workspaceId, inviteId),
      onSuccess: () => refresh(queryKeys.invites(workspaceId)),
    }),
  };
}

export function useBoards(workspaceId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.boards(workspaceId ?? ""),
    queryFn: () => api.listBoards(workspaceId ?? ""),
    enabled: Boolean(workspaceId),
    select: (data) => data.items,
  });
}

export function useBoard(boardId: string) {
  return useQuery({ queryKey: queryKeys.board(boardId), queryFn: () => api.getBoard(boardId) });
}

export function useBoardTasks(boardId: string) {
  return useQuery({
    queryKey: queryKeys.boardTasks(boardId),
    queryFn: () => api.listBoardTasks(boardId),
    select: (data) => data.items,
  });
}

export function useDueTasks(workspaceId: string | undefined, range: DueDateRangeQuery) {
  return useQuery({
    queryKey: queryKeys.dueTasks(workspaceId ?? "", range),
    queryFn: () => api.listDueTasks(workspaceId ?? "", range),
    enabled: Boolean(workspaceId),
    select: (data) => data.items,
  });
}

/** Mutations that change tasks; each refetches every task list on success. */
export function useTaskMutations() {
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: queryKeys.allTasks });
  return {
    create: useMutation({
      mutationFn: (vars: { boardId: string; body: Parameters<typeof api.createTask>[1] }) =>
        api.createTask(vars.boardId, vars.body),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: (vars: { taskId: string; patch: Parameters<typeof api.updateTask>[1] }) =>
        api.updateTask(vars.taskId, vars.patch),
      onSuccess,
      // 409: someone else saved first. Fetch their version, so reopening the task shows it.
      onError: (error) => {
        if (error instanceof ApiError && error.status === 409) void onSuccess();
      },
    }),
    remove: useMutation({ mutationFn: api.deleteTask, onSuccess }),
  };
}

/**
 * Drag and drop. The card moves in the cache at once (optimistic update); the server then
 * confirms. If it refuses (e.g. 409: someone else changed the task or the column), the cache is
 * rolled back. Either way the board is refetched afterwards, so it ends up showing the server's
 * order and the task's new version.
 */
export function useMoveTask(boardId: string) {
  const queryClient = useQueryClient();
  const key = queryKeys.boardTasks(boardId);
  return useMutation({
    mutationFn: (vars: { task: Task; status: TaskStatus; afterId: string | null }) =>
      api.moveTask(vars.task.id, {
        version: vars.task.version,
        status: vars.status,
        afterId: vars.afterId,
      }),
    onMutate: async (vars) => {
      // Stop an in-flight refetch from overwriting the optimistic order with the old one.
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<TaskList>(key);
      if (previous) {
        queryClient.setQueryData<TaskList>(key, {
          items: applyMove(previous.items, vars.task.id, vars.status, vars.afterId),
        });
      }
      return { previous };
    },
    onError: (_error, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.allTasks }),
  });
}

/**
 * A task's comments, a page at a time (newest page first; see lib/comments.ts for the cache
 * shape). `fetchNextPage` loads older comments.
 */
export function useTaskComments(taskId: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.comments(taskId),
    queryFn: ({ pageParam }) => api.listComments(taskId, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.olderCursor ?? undefined,
  });
}

/** A board's activity log, newest first; `fetchNextPage` loads older entries. */
export function useBoardActivity(boardId: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: queryKeys.activity(boardId),
    queryFn: ({ pageParam }) => api.listActivity(boardId, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.olderCursor ?? undefined,
    enabled,
  });
}

/** Adding, editing and deleting comments; each writes the result straight into the cache. */
export function useCommentMutations(taskId: string) {
  const queryClient = useQueryClient();
  const key = queryKeys.comments(taskId);
  const update = (change: (data: CommentPages) => CommentPages) =>
    queryClient.setQueryData<CommentPages>(key, (data) => (data ? change(data) : data));
  return {
    add: useMutation({
      mutationFn: (body: string) => api.addComment(taskId, body),
      onSuccess: (comment) => update((data) => upsertComment(data, comment)),
    }),
    edit: useMutation({
      mutationFn: (vars: { commentId: string; body: string }) =>
        api.editComment(vars.commentId, vars.body),
      onSuccess: (comment) => update((data) => upsertComment(data, comment)),
    }),
    remove: useMutation({
      mutationFn: (commentId: string) => api.deleteComment(commentId),
      onSuccess: (_result, commentId) => update((data) => removeComment(data, commentId)),
    }),
  };
}

export function useBoardMutations(workspaceId: string | undefined) {
  const queryClient = useQueryClient();
  const refreshBoards = () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.boards(workspaceId ?? "") });
  return {
    create: useMutation({
      mutationFn: (name: string) => api.createBoard(workspaceId ?? "", { name }),
      onSuccess: refreshBoards,
    }),
    rename: useMutation({
      mutationFn: (vars: { boardId: string; name: string }) =>
        api.renameBoard(vars.boardId, { name: vars.name }),
      onSuccess: (board) => {
        queryClient.setQueryData(queryKeys.board(board.id), board);
        return refreshBoards();
      },
    }),
    remove: useMutation({
      mutationFn: api.deleteBoard,
      onSuccess: (_result, boardId) => {
        queryClient.removeQueries({ queryKey: queryKeys.board(boardId) });
        queryClient.removeQueries({ queryKey: queryKeys.boardTasks(boardId) });
        return Promise.all([
          refreshBoards(),
          queryClient.invalidateQueries({ queryKey: queryKeys.allTasks }),
        ]);
      },
    }),
    clear: useMutation({
      mutationFn: api.clearBoard,
      onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.allTasks }),
    }),
  };
}
