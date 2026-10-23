import { describe, expect, it } from "vitest";
import { boardEventSchema } from "./events";

const BOARD = "00000000-0000-4000-8000-0000000000b0";

describe("boardEventSchema", () => {
  it("accepts each event shape", () => {
    for (const event of [
      { type: "task.deleted", boardId: BOARD, taskId: BOARD },
      { type: "board.deleted", boardId: BOARD },
      { type: "board.cleared", boardId: BOARD },
      { type: "resync", boardId: BOARD },
    ]) {
      expect(boardEventSchema.safeParse(event).success).toBe(true);
    }
  });

  it("rejects unknown types and missing fields, so a client ignores what it doesn't understand", () => {
    expect(boardEventSchema.safeParse({ type: "task.archived", boardId: BOARD }).success).toBe(
      false,
    );
    expect(boardEventSchema.safeParse({ type: "task.upserted", boardId: BOARD }).success).toBe(
      false,
    );
  });
});
