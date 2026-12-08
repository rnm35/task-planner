import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import pg from "pg";
import { expect, inject, it } from "vitest";
import { MIGRATIONS_FOLDER, runMigrations } from "../src/db/migrate";

/*
 * On Azure, migrations run as an init container in every new replica, so two replicas starting
 * together (a deploy that scales straight to two, or a scale-out during a deploy) migrate the same
 * database at the same moment. Each migration runs in a transaction, but two transactions both
 * creating the same table don't queue politely: the second fails once the first commits, and
 * that replica crash-loops. Each test uses a database of its own, created empty.
 */
async function withEmptyDatabase(run: (url: string) => Promise<void>): Promise<void> {
  const admin = new pg.Client({ connectionString: inject("databaseUrl") });
  await admin.connect();
  const name = `migrate_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  try {
    const url = new URL(inject("databaseUrl"));
    url.pathname = `/${name}`;
    await run(url.toString());
  } finally {
    await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
    await admin.end();
  }
}

async function appliedCount(url: string): Promise<number> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{ count: string }>(
      "SELECT count(*) FROM drizzle.__drizzle_migrations",
    );
    return Number(rows[0]!.count);
  } finally {
    await client.end();
  }
}

it("applies migrations once when several processes run them at the same time", async () => {
  const files = (await readdir(MIGRATIONS_FOLDER)).filter((file) => file.endsWith(".sql"));
  await withEmptyDatabase(async (url) => {
    await expect(
      Promise.all([runMigrations(url), runMigrations(url), runMigrations(url)]),
    ).resolves.toBeDefined();
    expect(await appliedCount(url)).toBe(files.length);
  });
}, 60_000);
