import Fastify from "fastify";
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { ForbiddenError, NotFoundError } from "../errors";
import { registerErrorHandling } from "./error-handler";

// A bare Fastify instance with only the error handling installed, so each error source can be
// triggered in isolation without a database.
const app = Fastify({ logger: false }).withTypeProvider<ZodTypeProvider>();
app.setValidatorCompiler(validatorCompiler);
app.setSerializerCompiler(serializerCompiler);
registerErrorHandling(app);

app.post(
  "/validate/:id",
  {
    schema: {
      params: z.object({ id: z.uuid() }),
      body: z.object({ title: z.string().min(1), nested: z.object({ n: z.number() }) }),
    },
  },
  () => ({ ok: true }),
);
app.get("/not-found", () => {
  throw new NotFoundError("Board");
});
app.get("/forbidden", () => {
  throw new ForbiddenError();
});
app.get("/boom", () => {
  throw new Error("connection string postgres://secret@db leaked?");
});
app.get("/bad-response", { schema: { response: { 200: z.object({ id: z.uuid() }) } } }, () => ({
  id: "not-a-uuid",
}));

beforeAll(() => app.ready());
afterAll(() => app.close());

describe("error handler", () => {
  it("maps schema validation errors to 400 with field paths", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/validate/00000000-0000-4000-8000-000000000000",
      payload: { title: "", nested: { n: "x" } },
    });
    expect(res.statusCode).toBe(400);
    const { error } = res.json();
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(error.details.map((d: { path: string }) => d.path).sort()).toEqual([
      "body.nested.n",
      "body.title",
    ]);
  });

  it("reports which part of the request was invalid", async () => {
    const res = await app.inject({ method: "POST", url: "/validate/123", payload: {} });
    expect(res.json().error.details[0].path).toBe("params.id");
  });

  it("passes through intentional AppErrors", async () => {
    expect((await app.inject("/not-found")).json()).toEqual({
      error: { code: "NOT_FOUND", message: "Board not found" },
    });
    expect((await app.inject("/forbidden")).statusCode).toBe(403);
  });

  it("hides the details of unexpected errors", async () => {
    const res = await app.inject("/boom");
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({
      error: { code: "INTERNAL_ERROR", message: "Internal server error" },
    });
    expect(res.body).not.toContain("secret");
  });

  it("treats a response that breaks its own schema as a server bug", async () => {
    const res = await app.inject("/bad-response");
    expect(res.statusCode).toBe(500);
    expect(res.json().error.code).toBe("INTERNAL_ERROR");
  });

  it("maps malformed JSON to 400 BAD_REQUEST", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/validate/00000000-0000-4000-8000-000000000000",
      headers: { "content-type": "application/json" },
      payload: "{not json",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("BAD_REQUEST");
  });

  it("maps unknown routes to 404 in the same shape", async () => {
    const res = await app.inject("/nope?x=1");
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      error: { code: "NOT_FOUND", message: "Route GET /nope not found" },
    });
  });
});
