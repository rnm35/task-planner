import {
  commentPageQuerySchema,
  commentPageSchema,
  commentParamsSchema,
  commentSchema,
  createCommentBodySchema,
  taskParamsSchema,
  updateCommentBodySchema,
} from "@taskplanner/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { Services } from "../../services";
import { actorOf } from "../request-context";
import { commonErrors, errors, noContent } from "./schemas";

export const commentRoutes: FastifyPluginAsyncZod<{ services: Services }> = async (
  app,
  { services },
) => {
  app.get(
    "/tasks/:taskId/comments",
    {
      schema: {
        tags: ["Comments"],
        summary: "A page of a task's comments, oldest first",
        description:
          "Returns the newest `limit` comments (default 50, max 100). To load older ones, pass " +
          "the page's `olderCursor` as `before`; it is null once the first comment is reached.",
        params: taskParamsSchema,
        querystring: commentPageQuerySchema,
        response: { 200: commentPageSchema, ...commonErrors, ...errors(404) },
      },
    },
    (request) => services.comments.list(actorOf(request), request.params.taskId, request.query),
  );

  app.post(
    "/tasks/:taskId/comments",
    {
      schema: {
        tags: ["Comments"],
        summary: "Comment on a task (needs write access)",
        params: taskParamsSchema,
        body: createCommentBodySchema,
        response: { 201: commentSchema, ...commonErrors, ...errors(403, 404) },
      },
    },
    async (request, reply) => {
      const comment = await services.comments.create(
        actorOf(request),
        request.params.taskId,
        request.body,
      );
      return reply.code(201).header("location", `/api/v1/comments/${comment.id}`).send(comment);
    },
  );

  app.patch(
    "/comments/:commentId",
    {
      schema: {
        tags: ["Comments"],
        summary: "Edit your own comment",
        params: commentParamsSchema,
        body: updateCommentBodySchema,
        response: { 200: commentSchema, ...commonErrors, ...errors(403, 404) },
      },
    },
    (request) => services.comments.update(actorOf(request), request.params.commentId, request.body),
  );

  app.delete(
    "/comments/:commentId",
    {
      schema: {
        tags: ["Comments"],
        summary: "Delete a comment (its author, or a workspace owner)",
        params: commentParamsSchema,
        response: { 204: noContent, ...commonErrors, ...errors(403, 404) },
      },
    },
    async (request, reply) => {
      await services.comments.delete(actorOf(request), request.params.commentId);
      return reply.code(204).send(null);
    },
  );
};
