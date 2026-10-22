import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

/*
 * A throwaway real PostgreSQL server for tests and for local development without Docker.
 * embedded-postgres ships the official binaries per platform as npm packages, so `pnpm install`
 * is all it needs. In CI, TEST_DATABASE_URL can point at a service container instead.
 */

// UTF-8 with an ICU (en-US) default collation, like a typical managed Postgres. This matters:
// under en-US "a0v" sorts before "a0V", which is why tasks.position is declared COLLATE "C".
const INITDB_FLAGS = [
  "--encoding=UTF8",
  "--locale-provider=icu",
  "--icu-locale=en-US",
  "--locale=C",
];

export interface RunningPostgres {
  url: (database: string) => string;
  createDatabase: (name: string) => Promise<void>;
  stop: () => Promise<void>;
}

export async function startEmbeddedPostgres(
  options: {
    dataDir?: string;
    port?: number;
    persistent?: boolean;
    user?: string;
    password?: string;
  } = {},
): Promise<RunningPostgres> {
  const dataDir = options.dataDir ?? (await mkdtemp(path.join(tmpdir(), "taskplanner-pg-")));
  const port = options.port ?? (await freePort());
  const user = options.user ?? "postgres";
  const password = options.password ?? "postgres";
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    port,
    user,
    password,
    persistent: options.persistent ?? false,
    initdbFlags: INITDB_FLAGS,
    onLog: () => {},
    onError: (message) => console.error("[postgres]", message),
  });

  if (!existsSync(path.join(dataDir, "PG_VERSION"))) await pg.initialise();
  await pg.start();

  return {
    url: (database) => `postgres://${user}:${password}@127.0.0.1:${port}/${database}`,
    createDatabase: (name) => pg.createDatabase(name),
    stop: async () => {
      await pg.stop();
      if (!options.persistent) await rm(dataDir, { recursive: true, force: true });
    },
  };
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (address && typeof address === "object") resolve(address.port);
        else reject(new Error("could not determine a free port"));
      });
    });
  });
}
