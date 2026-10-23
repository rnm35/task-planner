import {
  boardParamsSchema,
  createTaskBodySchema,
  dueDateRangeQuerySchema,
  moveTaskBodySchema,
  taskListSchema,
  taskParamsSchema,
  taskSchema,
  updateTaskBodySchema,
  workspaceParamsSchema,
} from "@taskplanner/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { Services } from "../../services";
import { actorOf } from "../request-context";
import { commonErrors, errors, noContent } from "./schemas";

export const taskRoutes: FastifyPluginAsyncZod<{ services: Services }> = async (
  app,
  { services },
) => {
  app.get(
    "/boards/:boardId/tasks",
    {
      schema: {
        tags: ["Tasks"],
        summary: "List a board's tasks in column order",
        params: boardParamsSchema,
        response: { 200: taskListSchema, ...commonErrors, ...errors(404) },
      },
    },
    async (request) => ({
      items: await services.tasks.listForBoard(actorOf(request), request.params.boardId),
    }),
  );

  app.post(
    "/boards/:boardId/tasks",
    {
      schema: {
        tags: ["Tasks"],
        summary: "Create a task at the end of its status column",
        params: boardParamsSchema,
        body: createTaskBodySchema,
        response: { 201: taskSchema, ...commonErrors, ...errors(403, 404) },
      },
    },
    async (request, reply) => {
      const task = await services.tasks.create(
        actorOf(request),
        request.params.boardId,
        request.body,
      );
      return reply.code(201).header("location", `/api/v1/tasks/${task.id}`).send(task);
    },
  );

  app.get(
    "/workspaces/:workspaceId/tasks",
    {
      schema: {
        tags: ["Tasks"],
        summary: "Tasks due within a date range (inclusive), across all boards",
        params: workspaceParamsSchema,
        querystring: dueDateRangeQuerySchema,
        response: { 200: taskListSchema, ...commonErrors, ...errors(404) },
      },
    },
    async (request) => ({
      items: await services.tasks.listDue(
        actorOf(request),
        request.params.workspaceId,
        request.query,
      ),
    }),
  );

  app.get(
    "/tasks/:taskId",
    {
      schema: {
        tags: ["Tasks"],
        summary: "Get a task",
        params: taskParamsSchema,
        response: { 200: taskSchema, ...commonErrors, ...errors(404) },
      },
    },
    (request) => services.tasks.get(actorOf(request), request.params.taskId),
  );

  app.patch(
    "/tasks/:taskId",
    {
      schema: {
        tags: ["Tasks"],
        summary: "Update some fields of a task",
        description:
          "Only fields present in the body change. Send `dueDate: null` to clear the due date. " +
          "Changing `status` moves the task to the end of the new column. `version` must be the " +
          "task's current version; if someone else changed it since, the update is refused (409).",
        params: taskParamsSchema,
        body: updateTaskBodySchema,
        response: { 200: taskSchema, ...commonErrors, ...errors(403, 404, 409) },
      },
    },
    (request) => services.tasks.update(actorOf(request), request.params.taskId, request.body),
  );

  app.post(
    "/tasks/:taskId/move",
    {
      schema: {
        tags: ["Tasks"],
        summary: "Move a task (drag and drop)",
        description:
          "Puts the task in column `status`, directly after task `afterId` (`null` = top of the " +
          "column). Only this task changes. 409 if the task's `version` is stale or `afterId` " +
          "is no longer in that column.",
        params: taskParamsSchema,
        body: moveTaskBodySchema,
        response: { 200: taskSchema, ...commonErrors, ...errors(403, 404, 409) },
      },
    },
    (request) => services.tasks.move(actorOf(request), request.params.taskId, request.body),
  );

  app.delete(
    "/tasks/:taskId",
    {
      schema: {
        tags: ["Tasks"],
        summary: "Delete a task",
        params: taskParamsSchema,
        response: { 204: noContent, ...commonErrors, ...errors(403, 404) },
      },
    },
    async (request, reply) => {
      await services.tasks.delete(actorOf(request), request.params.taskId);
      return reply.code(204).send(null);
    },
  );
};
