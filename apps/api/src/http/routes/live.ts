import { boardParamsSchema, LIVE_CLOSE_CODES, type BoardEvent } from "@taskplanner/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { AppError, ForbiddenError } from "../../errors";
import type { BoardHub, LiveClient } from "../../realtime/hub";
import type { PresenceTracker } from "../../realtime/presence";
import type { Services } from "../../services";
import type { ActorResolver } from "../actor";
import { comesFromTrustedOrigin } from "../csrf";
import { actorOf } from "../request-context";

/** A client this far behind (e.g. a stalled connection) is dropped rather than buffered for. */
const MAX_BUFFERED_BYTES = 1024 * 1024;
/** 1013 "Try Again Later": the client may reconnect (and will refetch). */
const CLOSE_TOO_SLOW = 1013;

export interface LiveOptions {
  services: Services;
  hub: BoardHub;
  presence: PresenceTracker;
  resolveActor: ActorResolver;
  trustedOrigins: readonly string[];
  /** How often to ping the client and re-check its session and access. */
  revalidateIntervalMs: number;
}

/**
 * GET /api/v1/boards/:boardId/live: a WebSocket that pushes the board's changes (BoardEvent from
 * packages/shared). Server to client only; anything the client sends is ignored.
 *
 * Before the upgrade it is an ordinary request in the /api/v1 scope: rate limited, the session
 * cookie resolved (401 without one), and then:
 * - the Origin must be one of ours. Browsers attach cookies to cross-site WebSocket handshakes
 *   and CORS doesn't apply to them, so without this check any website could open a socket with
 *   the visitor's session and read their boards (cross-site WebSocket hijacking);
 * - the caller must be able to read the board (404 otherwise, as for GET /boards/:id).
 *
 * After the upgrade, access can change while the socket is open. It is re-checked immediately
 * when the user's role or membership changes (a NOTIFY), and every `revalidateIntervalMs` for
 * everything else (sign-out everywhere, an expired session). The same timer pings the client and
 * drops it if the previous ping got no answer (a dead network path that never sent a close).
 */
export const liveRoutes: FastifyPluginAsyncZod<LiveOptions> = async (app, options) => {
  const { services, hub, presence, resolveActor, trustedOrigins, revalidateIntervalMs } = options;

  app.get(
    "/boards/:boardId/live",
    {
      websocket: true,
      // OpenAPI can't describe a WebSocket; the README documents it.
      schema: { hide: true, params: boardParamsSchema },
      // Runs before the upgrade, so a refusal is a normal HTTP error response.
      preHandler: async (request) => {
        if (!comesFromTrustedOrigin(request.headers, trustedOrigins)) {
          throw new ForbiddenError("Cross-site request blocked");
        }
        await services.boards.get(actorOf(request), request.params.boardId);
      },
    },
    async (socket, request) => {
      const actor = actorOf(request);
      const { boardId } = request.params;
      const board = await services.boards.get(actor, boardId);
      // The socket may have closed during that lookup, and its "close" event has then already
      // fired, unheard: the handler below isn't attached yet. Setting up now would leave a
      // presence row nobody removes (this instance's heartbeat keeps it fresh), a hub entry and a
      // ping timer. From here to `socket.on("close")` everything runs synchronously, so a close
      // can't slip in between this check and that handler.
      if (socket.readyState !== socket.OPEN) return;

      let alive = true;
      socket.on("pong", () => {
        alive = true;
      });

      const client: LiveClient = {
        userId: actor.userId,
        workspaceId: board.workspaceId,
        send(event: BoardEvent) {
          if (socket.readyState !== socket.OPEN) return;
          if (socket.bufferedAmount > MAX_BUFFERED_BYTES) {
            socket.close(CLOSE_TOO_SLOW, "Too far behind");
            return;
          }
          socket.send(JSON.stringify(event));
        },
        async revalidate() {
          try {
            const current = await resolveActor(request);
            if (current?.userId !== actor.userId) {
              socket.close(LIVE_CLOSE_CODES.UNAUTHENTICATED, "Session ended");
              return;
            }
            await services.boards.get(current, boardId);
          } catch (error) {
            if (error instanceof AppError && error.statusCode === 404) {
              socket.close(LIVE_CLOSE_CODES.NO_ACCESS, "No access to this board");
            } else {
              // A database hiccup isn't a reason to drop the client; try again next tick.
              request.log.warn({ err: error }, "live connection re-check failed");
            }
          }
        },
      };

      const timer = setInterval(() => {
        if (!alive) {
          socket.terminate();
          return;
        }
        alive = false;
        socket.ping();
        void client.revalidate();
      }, revalidateIntervalMs);

      hub.join(boardId, client);
      // Subscribed from here on, so a refetch that starts now can't miss a change: anything
      // committed earlier is in the refetch, anything later arrives as an event.
      client.send({ type: "resync", boardId });

      // Announce the new viewer to everyone on the board (this client included). If the socket
      // closes before the row is written, the row is removed as soon as it exists.
      const presenceRow = presence.join(boardId, actor.userId).catch((error: unknown) => {
        request.log.warn({ err: error }, "couldn't record presence");
        return null;
      });
      socket.on("close", () => {
        clearInterval(timer);
        hub.leave(boardId, client);
        void presenceRow.then((connectionId) =>
          connectionId
            ? presence.leave(connectionId).catch((error: unknown) => {
                request.log.warn({ err: error }, "couldn't remove presence");
              })
            : undefined,
        );
      });
    },
  );
};
