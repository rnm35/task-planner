import type { DueDateRangeQuery } from "@taskplanner/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";

/*
 * Query keys are hierarchical so invalidation can be coarse where that's simplest: any task
 * change invalidates everything under ["tasks"] (the board view and the calendar), because a
 * status or due-date change can move a task between both.
 */
export const queryKeys = {
  me: ["me"] as const,
  boards: (workspaceId: string) => ["boards", workspaceId] as const,
  board: (boardId: string) => ["board", boardId] as const,
  allTasks: ["tasks"] as const,
  boardTasks: (boardId: string) => ["tasks", "board", boardId] as const,
  dueTasks: (workspaceId: string, range: DueDateRangeQuery) =>
    ["tasks", "due", workspaceId, range.dueFrom, range.dueTo] as const,
};

export function useMe() {
  return useQuery({ queryKey: queryKeys.me, queryFn: api.me, staleTime: 5 * 60_000 });
}

/**
 * The workspace the UI is working in. For now each user has exactly one (the seeded demo
 * workspace); a workspace switcher comes with multi-user support.
 */
export function useCurrentWorkspace() {
  const me = useMe();
  return {
    workspace: me.data?.workspaces[0],
    isSuccess: me.isSuccess,
    isError: me.isError,
    error: me.error,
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
    }),
    remove: useMutation({ mutationFn: api.deleteTask, onSuccess }),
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
