import { z } from "zod";
import { AppError } from "../errors";

/*
 * Keyset pagination cursors (used by comments and the activity log). Opaque to clients:
 * base64url of [createdAt, id] of the last row on a page. Decoding validates both parts, so a
 * tampered cursor is a 400, not a SQL error. Tables paged this way store millisecond timestamps,
 * so a cursor built from a JavaScript Date points at exactly the row it came from.
 */
export interface Cursor {
  createdAt: Date;
  id: string;
}

const cursorSchema = z.tuple([z.iso.datetime(), z.uuid()]);

export function encodeCursor(row: Cursor): string {
  return Buffer.from(JSON.stringify([row.createdAt.toISOString(), row.id])).toString("base64url");
}

export function decodeCursor(cursor: string): Cursor {
  try {
    const [createdAt, id] = cursorSchema.parse(
      JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
    );
    return { createdAt: new Date(createdAt), id };
  } catch {
    throw new AppError(400, "VALIDATION_ERROR", "Invalid cursor", [
      { path: "querystring.before", message: "Not a cursor from a previous page" },
    ]);
  }
}

/**
 * Splits a query result fetched with `limit + 1` rows into the page and the cursor for the
 * next one (null when the extra row wasn't there, i.e. nothing further).
 */
export function pageOf<T extends Cursor>(rows: T[], limit: number) {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return { page, nextCursor: rows.length > limit && last ? encodeCursor(last) : null };
}
