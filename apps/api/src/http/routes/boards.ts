import {
  boardListSchema,
  boardParamsSchema,
  boardSchema,
  clearBoardResponseSchema,
  createBoardBodySchema,
  updateBoardBodySchema,
  workspaceParamsSchema,
} from "@taskplanner/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { Services } from "../../services";
import { actorOf } from "../request-context";
import { commonErrors, errors, noContent } from "./schemas";

/*
 * Handlers are deliberately thin: Fastify has already validated params/body against the shared
 * Zod schemas, the service does authorisation and business rules, and the handler only picks
 * the status code.
 */
export const boardRoutes: FastifyPluginAsyncZod<{ services: Services }> = async (
  app,
  { services },
) => {
  app.get(
    "/workspaces/:workspaceId/boards",
    {
      schema: {
        tags: ["Boards"],
        summary: "List boards in a workspace",
        params: workspaceParamsSchema,
        response: { 200: boardListSchema, ...commonErrors, ...errors(404) },
      },
    },
    async (request) => ({
      items: await services.boards.list(actorOf(request), request.params.workspaceId),
    }),
  );

  app.post(
    "/workspaces/:workspaceId/boards",
    {
      schema: {
        tags: ["Boards"],
        summary: "Create a board",
        params: workspaceParamsSchema,
        body: createBoardBodySchema,
        response: { 201: boardSchema, ...commonErrors, ...errors(403, 404) },
      },
    },
    async (request, reply) => {
      const board = await services.boards.create(
        actorOf(request),
        request.params.workspaceId,
        request.body,
      );
      return reply.code(201).header("location", `/api/v1/boards/${board.id}`).send(board);
    },
  );

  app.get(
    "/boards/:boardId",
    {
      schema: {
        tags: ["Boards"],
        summary: "Get a board",
        params: boardParamsSchema,
        response: { 200: boardSchema, ...commonErrors, ...errors(404) },
      },
    },
    (request) => services.boards.get(actorOf(request), request.params.boardId),
  );

  app.patch(
    "/boards/:boardId",
    {
      schema: {
        tags: ["Boards"],
        summary: "Rename a board",
        params: boardParamsSchema,
        body: updateBoardBodySchema,
        response: { 200: boardSchema, ...commonErrors, ...errors(403, 404) },
      },
    },
    (request) => services.boards.rename(actorOf(request), request.params.boardId, request.body),
  );

  app.delete(
    "/boards/:boardId",
    {
      schema: {
        tags: ["Boards"],
        summary: "Delete a board and all its tasks",
        params: boardParamsSchema,
        response: { 204: noContent, ...commonErrors, ...errors(403, 404) },
      },
    },
    async (request, reply) => {
      await services.boards.delete(actorOf(request), request.params.boardId);
      return reply.code(204).send(null);
    },
  );

  app.delete(
    "/boards/:boardId/tasks",
    {
      schema: {
        tags: ["Boards"],
        summary: "Delete every task on a board",
        params: boardParamsSchema,
        response: { 200: clearBoardResponseSchema, ...commonErrors, ...errors(403, 404) },
      },
    },
    async (request) => ({
      deletedCount: await services.boards.clear(actorOf(request), request.params.boardId),
    }),
  );
};
