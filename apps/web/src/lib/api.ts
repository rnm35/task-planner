import {
  createdInviteSchema,
  inviteListSchema,
  invitePreviewSchema,
  memberListSchema,
  memberSchema,
  workspaceMembershipSchema,
  type CreateInviteBody,
  type WorkspaceRole,
  activityPageSchema,
  boardListSchema,
  boardSchema,
  createdTokenSchema,
  personalAccessTokenListSchema,
  type CreateTokenInput,
  draftTaskResponseSchema,
  featuresSchema,
  commentPageSchema,
  commentSchema,
  clearBoardResponseSchema,
  errorResponseSchema,
  meResponseSchema,
  taskListSchema,
  taskSchema,
  type CreateBoardBody,
  type CreateTaskInput,
  type DueDateRangeQuery,
  type MoveTaskBody,
  type ErrorCode,
  type UpdateBoardBody,
  type UpdateTaskBody,
  type ValidationIssue,
} from "@taskplanner/shared";
import type { z } from "zod";

/*
 * Typed API client. Request bodies are typed from the shared Zod schemas, and every response is
 * parsed with the same schemas the server serialises with, so a contract drift between client
 * and server fails loudly here instead of rendering `undefined` somewhere in the UI.
 */

export const BASE_URL: string = import.meta.env.VITE_API_URL || "/api/v1";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details: ValidationIssue[] = [],
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type Method = "GET" | "POST" | "PATCH" | "DELETE";

async function request<S extends z.ZodType>(
  method: Method,
  path: string,
  schema: S,
  body?: unknown,
): Promise<z.output<S>>;
async function request(method: Method, path: string, schema: null, body?: unknown): Promise<void>;
async function request(
  method: Method,
  path: string,
  schema: z.ZodType | null,
  body?: unknown,
): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    // Sends the session cookie once authentication exists.
    credentials: "include",
  });

  if (!response.ok) throw await toApiError(response);
  if (schema === null || response.status === 204) return undefined;
  return schema.parse(await response.json());
}

async function toApiError(response: Response): Promise<ApiError> {
  const parsed = errorResponseSchema.safeParse(await response.json().catch(() => null));
  if (parsed.success) {
    const { code, message, details } = parsed.data.error;
    return new ApiError(response.status, code, message, details);
  }
  // Not our API's error shape (e.g. a proxy's HTML error page).
  return new ApiError(response.status, "INTERNAL_ERROR", `Request failed (${response.status})`);
}

const id = encodeURIComponent;

export const api = {
  me: () => request("GET", "/me", meResponseSchema),

  listBoards: (workspaceId: string) =>
    request("GET", `/workspaces/${id(workspaceId)}/boards`, boardListSchema),
  createBoard: (workspaceId: string, body: CreateBoardBody) =>
    request("POST", `/workspaces/${id(workspaceId)}/boards`, boardSchema, body),
  getBoard: (boardId: string) => request("GET", `/boards/${id(boardId)}`, boardSchema),
  renameBoard: (boardId: string, body: UpdateBoardBody) =>
    request("PATCH", `/boards/${id(boardId)}`, boardSchema, body),
  deleteBoard: (boardId: string) => request("DELETE", `/boards/${id(boardId)}`, null),
  clearBoard: (boardId: string) =>
    request("DELETE", `/boards/${id(boardId)}/tasks`, clearBoardResponseSchema),

  listBoardTasks: (boardId: string) =>
    request("GET", `/boards/${id(boardId)}/tasks`, taskListSchema),
  listDueTasks: (workspaceId: string, range: DueDateRangeQuery) => {
    const query = new URLSearchParams({ dueFrom: range.dueFrom, dueTo: range.dueTo });
    return request(
      "GET",
      `/workspaces/${id(workspaceId)}/tasks?${query.toString()}`,
      taskListSchema,
    );
  },
  createTask: (boardId: string, body: CreateTaskInput) =>
    request("POST", `/boards/${id(boardId)}/tasks`, taskSchema, body),
  updateTask: (taskId: string, patch: UpdateTaskBody) =>
    request("PATCH", `/tasks/${id(taskId)}`, taskSchema, patch),
  moveTask: (taskId: string, body: MoveTaskBody) =>
    request("POST", `/tasks/${id(taskId)}/move`, taskSchema, body),
  deleteTask: (taskId: string) => request("DELETE", `/tasks/${id(taskId)}`, null),

  features: () => request("GET", "/features", featuresSchema),

  listTokens: () => request("GET", "/tokens", personalAccessTokenListSchema),
  createToken: (body: CreateTokenInput) => request("POST", "/tokens", createdTokenSchema, body),
  revokeToken: (tokenId: string) => request("DELETE", `/tokens/${id(tokenId)}`, null),
  draftTask: (boardId: string, body: { text: string; today: string }) =>
    request("POST", `/boards/${id(boardId)}/tasks/draft`, draftTaskResponseSchema, body),

  listActivity: (boardId: string, before?: string) => {
    const query = before ? `?${new URLSearchParams({ before }).toString()}` : "";
    return request("GET", `/boards/${id(boardId)}/activity${query}`, activityPageSchema);
  },

  listComments: (taskId: string, before?: string) => {
    const query = before ? `?${new URLSearchParams({ before }).toString()}` : "";
    return request("GET", `/tasks/${id(taskId)}/comments${query}`, commentPageSchema);
  },
  addComment: (taskId: string, body: string) =>
    request("POST", `/tasks/${id(taskId)}/comments`, commentSchema, { body }),
  editComment: (commentId: string, body: string) =>
    request("PATCH", `/comments/${id(commentId)}`, commentSchema, { body }),
  deleteComment: (commentId: string) => request("DELETE", `/comments/${id(commentId)}`, null),

  createWorkspace: (name: string) =>
    request("POST", "/workspaces", workspaceMembershipSchema, { name }),
  renameWorkspace: (workspaceId: string, name: string) =>
    request("PATCH", `/workspaces/${id(workspaceId)}`, workspaceMembershipSchema, { name }),
  deleteWorkspace: (workspaceId: string) =>
    request("DELETE", `/workspaces/${id(workspaceId)}`, null),

  listMembers: (workspaceId: string) =>
    request("GET", `/workspaces/${id(workspaceId)}/members`, memberListSchema),
  changeRole: (workspaceId: string, userId: string, role: WorkspaceRole) =>
    request("PATCH", `/workspaces/${id(workspaceId)}/members/${id(userId)}`, memberSchema, {
      role,
    }),
  removeMember: (workspaceId: string, userId: string) =>
    request("DELETE", `/workspaces/${id(workspaceId)}/members/${id(userId)}`, null),

  listInvites: (workspaceId: string) =>
    request("GET", `/workspaces/${id(workspaceId)}/invites`, inviteListSchema),
  createInvite: (workspaceId: string, body: CreateInviteBody) =>
    request("POST", `/workspaces/${id(workspaceId)}/invites`, createdInviteSchema, body),
  revokeInvite: (workspaceId: string, inviteId: string) =>
    request("DELETE", `/workspaces/${id(workspaceId)}/invites/${id(inviteId)}`, null),
  // Tokens go in the body, never the URL (they would end up in logs).
  previewInvite: (token: string) =>
    request("POST", "/invites/preview", invitePreviewSchema, { token }),
  acceptInvite: (token: string) =>
    request("POST", "/invites/accept", workspaceMembershipSchema, { token }),
};

/** A message suitable for showing to the user. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.details.length > 0
      ? error.details.map((issue) => issue.message).join("; ")
      : error.message;
  }
  return "Something went wrong. Please try again.";
}
