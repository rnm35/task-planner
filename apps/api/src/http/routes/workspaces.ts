import {
  createdInviteSchema,
  createInviteBodySchema,
  createWorkspaceBodySchema,
  inviteListSchema,
  inviteParamsSchema,
  invitePreviewSchema,
  inviteTokenBodySchema,
  memberListSchema,
  memberParamsSchema,
  memberSchema,
  updateMemberBodySchema,
  updateWorkspaceBodySchema,
  workspaceMembershipSchema,
  workspaceParamsSchema,
} from "@taskplanner/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { Services } from "../../services";
import { actorOf } from "../request-context";
import { commonErrors, errors, noContent } from "./schemas";

/*
 * Workspaces, members and invites. Authorisation (member / owner) is decided in
 * WorkspaceService; these handlers only map to HTTP.
 */
export const workspaceRoutes: FastifyPluginAsyncZod<{ services: Services }> = async (
  app,
  { services },
) => {
  const workspaces = services.workspaces;

  app.post(
    "/workspaces",
    {
      schema: {
        tags: ["Workspaces"],
        summary: "Create a workspace (you become its owner)",
        body: createWorkspaceBodySchema,
        response: { 201: workspaceMembershipSchema, ...commonErrors },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await workspaces.create(actorOf(request), request.body)),
  );

  app.patch(
    "/workspaces/:workspaceId",
    {
      schema: {
        tags: ["Workspaces"],
        summary: "Rename a workspace (owners)",
        params: workspaceParamsSchema,
        body: updateWorkspaceBodySchema,
        response: { 200: workspaceMembershipSchema, ...commonErrors, ...errors(403, 404) },
      },
    },
    (request) => workspaces.rename(actorOf(request), request.params.workspaceId, request.body),
  );

  app.delete(
    "/workspaces/:workspaceId",
    {
      schema: {
        tags: ["Workspaces"],
        summary: "Delete a workspace with all its boards and tasks (owners)",
        params: workspaceParamsSchema,
        response: { 204: noContent, ...commonErrors, ...errors(403, 404) },
      },
    },
    async (request, reply) => {
      await workspaces.delete(actorOf(request), request.params.workspaceId);
      return reply.code(204).send(null);
    },
  );

  app.get(
    "/workspaces/:workspaceId/members",
    {
      schema: {
        tags: ["Members"],
        summary: "List the members of a workspace",
        params: workspaceParamsSchema,
        response: { 200: memberListSchema, ...commonErrors, ...errors(404) },
      },
    },
    async (request) => ({
      items: await workspaces.listMembers(actorOf(request), request.params.workspaceId),
    }),
  );

  app.patch(
    "/workspaces/:workspaceId/members/:userId",
    {
      schema: {
        tags: ["Members"],
        summary: "Change a member's role (owners)",
        description: "Fails with 409 if it would leave the workspace without an owner.",
        params: memberParamsSchema,
        body: updateMemberBodySchema,
        response: { 200: memberSchema, ...commonErrors, ...errors(403, 404, 409) },
      },
    },
    (request) =>
      workspaces.changeRole(
        actorOf(request),
        request.params.workspaceId,
        request.params.userId,
        request.body.role,
      ),
  );

  app.delete(
    "/workspaces/:workspaceId/members/:userId",
    {
      schema: {
        tags: ["Members"],
        summary: "Remove a member (owners), or leave (your own user id)",
        description: "Fails with 409 if it would leave the workspace without an owner.",
        params: memberParamsSchema,
        response: { 204: noContent, ...commonErrors, ...errors(403, 404, 409) },
      },
    },
    async (request, reply) => {
      await workspaces.removeMember(
        actorOf(request),
        request.params.workspaceId,
        request.params.userId,
      );
      return reply.code(204).send(null);
    },
  );

  app.get(
    "/workspaces/:workspaceId/invites",
    {
      schema: {
        tags: ["Invites"],
        summary: "List pending invites (owners)",
        params: workspaceParamsSchema,
        response: { 200: inviteListSchema, ...commonErrors, ...errors(403, 404) },
      },
    },
    async (request) => ({
      items: await workspaces.listInvites(actorOf(request), request.params.workspaceId),
    }),
  );

  app.post(
    "/workspaces/:workspaceId/invites",
    {
      schema: {
        tags: ["Invites"],
        summary: "Create a single-use invite link (owners)",
        description: "The link is returned only in this response. It expires after 7 days.",
        params: workspaceParamsSchema,
        body: createInviteBodySchema,
        response: { 201: createdInviteSchema, ...commonErrors, ...errors(403, 404) },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          await workspaces.createInvite(actorOf(request), request.params.workspaceId, request.body),
        ),
  );

  app.delete(
    "/workspaces/:workspaceId/invites/:inviteId",
    {
      schema: {
        tags: ["Invites"],
        summary: "Revoke a pending invite (owners)",
        params: inviteParamsSchema,
        response: { 204: noContent, ...commonErrors, ...errors(403, 404) },
      },
    },
    async (request, reply) => {
      await workspaces.revokeInvite(
        actorOf(request),
        request.params.workspaceId,
        request.params.inviteId,
      );
      return reply.code(204).send(null);
    },
  );

  // The token is sent in the body, not the URL, so it never appears in access logs.
  app.post(
    "/invites/preview",
    {
      schema: {
        tags: ["Invites"],
        summary: "What an invite link offers",
        body: inviteTokenBodySchema,
        response: { 200: invitePreviewSchema, ...commonErrors, ...errors(404) },
      },
    },
    (request) => workspaces.previewInvite(actorOf(request), request.body.token),
  );

  app.post(
    "/invites/accept",
    {
      schema: {
        tags: ["Invites"],
        summary: "Join a workspace with an invite link",
        body: inviteTokenBodySchema,
        response: { 200: workspaceMembershipSchema, ...commonErrors, ...errors(404, 409) },
      },
    },
    (request) => workspaces.acceptInvite(actorOf(request), request.body.token),
  );
};
