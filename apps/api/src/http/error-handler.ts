import type { ErrorCode, ErrorResponse, ValidationIssue } from "@taskplanner/shared";
import type { FastifyError, FastifyInstance } from "fastify";
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
} from "fastify-type-provider-zod";
import { AppError } from "../errors";

/**
 * One place that decides what an error looks like on the wire. Every non-2xx response is
 * `{ error: { code, message, details? } }`; clients switch on `code`, never on `message`.
 */
export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError, request, reply) => {
    // 1. Request didn't match the route's Zod schema (body, querystring or params).
    if (hasZodFastifySchemaValidationErrors(error)) {
      const location = error.validationContext ?? "request";
      const details: ValidationIssue[] = error.validation.map((issue) => ({
        path: [location, ...issue.instancePath.split("/").filter(Boolean)].join("."),
        message: issue.message ?? "Invalid value",
      }));
      return reply.code(400).send(body("VALIDATION_ERROR", "Request validation failed", details));
    }

    // 2. Errors the service layer raised on purpose (404, 403, ...).
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send(body(error.code, error.message, error.details));
    }

    // 3. Our own response didn't match its schema: a bug, never the client's fault.
    if (isResponseSerializationError(error)) {
      request.log.error({ err: error, issues: error.cause.issues }, "response failed schema");
      return reply.code(500).send(body("INTERNAL_ERROR", "Internal server error"));
    }

    // 4. Client errors raised by Fastify itself: malformed JSON, body too large, wrong content type.
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      return reply.code(status).send(body(clientErrorCode(status), error.message));
    }

    // 5. Anything else is unexpected. Log everything, reveal nothing (no stack traces or SQL).
    request.log.error({ err: error }, "unhandled error");
    return reply.code(500).send(body("INTERNAL_ERROR", "Internal server error"));
  });

  app.setNotFoundHandler((request, reply) => {
    return reply
      .code(404)
      .send(body("NOT_FOUND", `Route ${request.method} ${request.url.split("?")[0]} not found`));
  });
}

function body(code: ErrorCode, message: string, details?: ValidationIssue[]): ErrorResponse {
  return { error: details ? { code, message, details } : { code, message } };
}

function clientErrorCode(status: number): ErrorCode {
  switch (status) {
    case 401:
      return "UNAUTHENTICATED";
    case 403:
      return "FORBIDDEN";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    case 413:
      return "PAYLOAD_TOO_LARGE";
    case 415:
      return "UNSUPPORTED_MEDIA_TYPE";
    default:
      return "BAD_REQUEST";
  }
}
