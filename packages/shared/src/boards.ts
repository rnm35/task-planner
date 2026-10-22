import { z } from "zod";
import { idSchema, listOf, timestampSchema } from "./common";

export const BOARD_NAME_MAX = 100;
export const boardNameSchema = z.string().trim().min(1, "Name is required").max(BOARD_NAME_MAX);

export const boardSchema = z
  .object({
    id: idSchema,
    workspaceId: idSchema,
    name: z.string(),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .meta({ id: "Board" });
export type Board = z.infer<typeof boardSchema>;

export const boardListSchema = listOf(boardSchema).meta({ id: "BoardList" });
export type BoardList = z.infer<typeof boardListSchema>;

// Request bodies are strict: unknown keys are a 400, not silently ignored, so client typos surface.
export const createBoardBodySchema = z.strictObject({ name: boardNameSchema });
export type CreateBoardBody = z.infer<typeof createBoardBodySchema>;

export const updateBoardBodySchema = z.strictObject({ name: boardNameSchema });
export type UpdateBoardBody = z.infer<typeof updateBoardBodySchema>;

export const boardParamsSchema = z.object({ boardId: idSchema });

export const clearBoardResponseSchema = z
  .object({ deletedCount: z.number().int().nonnegative() })
  .meta({ id: "ClearBoardResult" });
export type ClearBoardResponse = z.infer<typeof clearBoardResponseSchema>;
