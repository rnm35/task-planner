import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, errorMessage } from "./api";

function mockFetch(status: number, body?: unknown) {
  const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) =>
    body === undefined
      ? new Response(null, { status })
      : new Response(typeof body === "string" ? body : JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const BOARD = {
  id: "6f1c2a1e-8a43-4b55-9a3e-3f0b8c1d2e4f",
  workspaceId: "0b6a7c3e-1d2f-4e5a-8b9c-0d1e2f3a4b5c",
  name: "Board",
  createdAt: "2024-05-01T05:49:48.000Z",
  updatedAt: "2024-05-01T05:49:48.000Z",
};

describe("api client", () => {
  it("sends JSON to the versioned API and parses the response", async () => {
    const fetchMock = mockFetch(201, BOARD);
    await expect(api.createBoard(BOARD.workspaceId, { name: "Board" })).resolves.toEqual(BOARD);
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/v1/workspaces/${BOARD.workspaceId}/boards`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ name: "Board" }),
        headers: { "content-type": "application/json" },
      }),
    );
  });

  it("sends a PATCH with the version and only the changed fields", async () => {
    const fetchMock = mockFetch(400, { error: { code: "VALIDATION_ERROR", message: "x" } });
    await api.updateTask(BOARD.id, { version: 3, status: "done" }).catch(() => undefined);
    expect(fetchMock.mock.calls[0]).toEqual([
      `/api/v1/tasks/${BOARD.id}`,
      expect.objectContaining({ method: "PATCH", body: '{"version":3,"status":"done"}' }),
    ]);
  });

  it("returns nothing for 204 responses", async () => {
    mockFetch(204);
    await expect(api.deleteTask(BOARD.id)).resolves.toBeUndefined();
  });

  it("turns the API error shape into an ApiError", async () => {
    mockFetch(400, {
      error: {
        code: "VALIDATION_ERROR",
        message: "Request validation failed",
        details: [{ path: "body.name", message: "Name is required" }],
      },
    });
    const error = await api.createBoard(BOARD.workspaceId, { name: "" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, code: "VALIDATION_ERROR" });
    expect(errorMessage(error)).toBe("Name is required");
  });

  it("copes with non-JSON error bodies", async () => {
    mockFetch(502, "<html>Bad gateway</html>");
    const error = await api.me().catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 502, code: "INTERNAL_ERROR" });
  });

  it("rejects responses that don't match the shared schema (contract drift)", async () => {
    mockFetch(200, { ...BOARD, createdAt: "yesterday" });
    await expect(api.getBoard(BOARD.id)).rejects.toThrow();
  });

  it("encodes path parameters", async () => {
    const fetchMock = mockFetch(404, { error: { code: "NOT_FOUND", message: "Board not found" } });
    await api.getBoard("../me").catch(() => undefined);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/boards/..%2Fme");
  });
});
