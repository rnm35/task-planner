import { errorResponseSchema } from "@taskplanner/shared";
import { z } from "zod";

/** Documents the error responses a route can return (also used to serialise them). */
export function errors(...statuses: Array<400 | 401 | 403 | 404 | 409 | 429 | 503>) {
  return Object.fromEntries(statuses.map((status) => [status, errorResponseSchema]));
}

/** Every authenticated route can fail validation (400) or authentication (401). */
export const commonErrors = errors(400, 401);

/** 204 responses have no body at all. */
export const noContent = z.null().describe("No content");
