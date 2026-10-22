# Task Planner

A **Kanban-style task planner**: boards with **To do → In progress → Done** columns, task
priorities with per-column priority sorting, due dates, and a **month calendar** of everything due.

This started as BSc coursework (React + Express + MySQL) and is being rebuilt step by step into a
production-grade, multi-user app. The original version is the first commit in this repository.

> **Status: the foundation rebuild is complete.** The data model and API are
> multi-tenant (workspaces, memberships, roles, and authorisation on every request), but there is
> **no login yet**: every request acts as one seeded demo user. Accounts, sessions and MFA are
> next. Nothing is deployed yet.

---

## Features (implemented and tested)

- **Boards**: create, rename, delete (deleting a board deletes its tasks), clear all tasks.
- **Tasks**: create, edit, delete. Each has a title, description, status, priority
  (`low`/`medium`/`high`) and an optional due date. Edits send only the fields that changed.
- **Columns** keep a stable order (new tasks go to the end). Each column can be sorted by priority
  (high→low, low→high, or board order).
- **Calendar view**: every task due in the selected month, across all boards, filterable by status.
- **API**: versioned REST API under `/api/v1`, with validation on every input, a single error format, and
  generated OpenAPI docs at `/api/docs/`.
- Light / dark / system theme. Responsive layout with a mobile navigation sheet.

## Tech stack

| Layer    | Technologies                                                                                        |
| -------- | --------------------------------------------------------------------------------------------------- |
| Shared   | TypeScript (strict), Zod 4: one set of schemas for validation, API types and OpenAPI                |
| API      | Node 22, Fastify 5, fastify-type-provider-zod, Drizzle ORM + node-postgres, pino, Scalar API docs   |
| Database | PostgreSQL 18, versioned SQL migrations (drizzle-kit)                                               |
| Web      | React 19, Vite 8, React Router 7, TanStack Query 5, React Hook Form, shadcn/ui (Radix + Tailwind 3) |
| Tooling  | pnpm workspaces, Vitest, ESLint 10 (type-aware) + Prettier, Docker / docker compose                 |

## Architecture

```
packages/shared   Zod schemas (request/response/error), constants, date helpers. Used by both apps.
apps/api          Fastify API
  src/http/         routes: schema + status code only; error handler; request context
  src/services/     use cases: authorisation and business rules (pure rules unit-tested)
  src/repositories/ SQL only (Drizzle); accept a db or a transaction
  src/db/           schema.ts, generated SQL migrations, migrate + seed scripts
apps/web          React SPA; typed API client that validates responses with the shared schemas
```

**Why a separate SPA and API, not Next.js?** Real-time collaboration (planned) runs over
WebSockets, which needs long-lived connections. Serverless hosting handles those poorly. A
static SPA plus a long-running API keeps that simple and lets each part be hosted where it fits.

**Why PostgreSQL?** Strong constraints (CHECK, FK cascades, expression indexes),
row locking for safe ordering, pgvector for planned semantic search, and good managed free
tiers.

### Design decisions worth knowing

- **Tenancy and authorisation.** `users ──< memberships >── workspaces ──< boards ──< tasks`.
  Every service method loads the target _together with the caller's role_ and calls
  `authorize()`. A non-member gets **404** (so IDs from other tenants aren't confirmed to exist).
  A member without the right role gets **403**; writes need `editor` or `owner`. Every board and task endpoint has
  tests for unauthenticated, other-tenant, viewer and editor callers.
- **Dates.** A due date is a calendar date, not an instant. It is a Postgres `date`, sent as
  `"YYYY-MM-DD"` and never turned into a JS `Date` on the server. The client converts using local
  calendar fields. This fixes the original's off-by-one-day bug across timezones (tested in five
  timezones from UTC−11 to UTC+14). Timestamps are ISO-8601 UTC.
- **Ordering.** Tasks carry a fractional-index `position` key (`COLLATE "C"`, so it sorts byte-wise
  under any database locale), unique per `(board, status)`. Appends lock the board row, so
  concurrent creates can't collide. Drag-and-drop reordering (planned) will update a single row.
- **Partial updates.** `PATCH /tasks/:id` changes only the fields sent. The original `PUT` wrote
  `NULL` into every field that was omitted.
- **Errors.** Every non-2xx response is `{ "error": { "code", "message", "details"? } }`.
  Validation details name the field (`body.title`). Unexpected errors are logged with the request
  ID and returned as a generic 500.

## API overview

Base URL `/api/v1`. Interactive docs: `http://localhost:3000/api/docs/` (OpenAPI JSON at
`/api/docs/openapi.json`).

| Method   | Path                                               | Description                               |
| -------- | -------------------------------------------------- | ----------------------------------------- |
| `GET`    | `/me`                                              | Current user and their workspaces + roles |
| `GET`    | `/workspaces/:workspaceId/boards`                  | List boards                               |
| `POST`   | `/workspaces/:workspaceId/boards`                  | Create a board `{ name }`                 |
| `GET`    | `/workspaces/:workspaceId/tasks?dueFrom=…&dueTo=…` | Tasks due in a date range (calendar)      |
| `GET`    | `/boards/:boardId`                                 | Get a board                               |
| `PATCH`  | `/boards/:boardId`                                 | Rename `{ name }`                         |
| `DELETE` | `/boards/:boardId`                                 | Delete board and its tasks (204)          |
| `GET`    | `/boards/:boardId/tasks`                           | Tasks in column order                     |
| `POST`   | `/boards/:boardId/tasks`                           | Create a task                             |
| `DELETE` | `/boards/:boardId/tasks`                           | Clear the board → `{ deletedCount }`      |
| `GET`    | `/tasks/:taskId`                                   | Get a task                                |
| `PATCH`  | `/tasks/:taskId`                                   | Update some fields                        |
| `DELETE` | `/tasks/:taskId`                                   | Delete (204)                              |

Probes: `GET /healthz` (process up) and `GET /readyz` (database reachable, else 503).

## Getting started

Prerequisites: Node.js ≥ 22.12 and pnpm 10 (`corepack enable` or `npm i -g pnpm@10`).

```bash
pnpm install
cp .env.example .env
```

Start PostgreSQL, either with Docker:

```bash
docker compose up -d db
```

or without Docker. This runs PostgreSQL from binaries bundled as an npm package and keeps data in `.data/`:

```bash
pnpm db:local
```

Then, in another terminal:

```bash
pnpm db:migrate
pnpm db:seed
pnpm dev
```

Open http://localhost:5173. The Vite dev server proxies `/api` to the API on port 3000.
`pnpm db:seed` loads the original sample data (2 boards, 20 tasks, due May–June 2024) and can be
re-run to reset it.

The full stack also has Dockerfiles and a compose file (`docker compose up --build`: web on :8080,
API on :3000, migrations run first). These have **not yet been run end to end**.

## Scripts (repo root)

| Command                            | Purpose                                            |
| ---------------------------------- | -------------------------------------------------- |
| `pnpm dev`                         | API (watch mode) + web dev server                  |
| `pnpm build`                       | Build every package                                |
| `pnpm lint` / `pnpm format:check`  | ESLint (type-aware) / Prettier                     |
| `pnpm typecheck`                   | `tsc --noEmit` in every package                    |
| `pnpm test`                        | All unit and integration tests                     |
| `pnpm db:generate --name <change>` | New SQL migration from `apps/api/src/db/schema.ts` |
| `pnpm db:migrate` / `pnpm db:seed` | Apply migrations / load (or reset) demo data       |
| `pnpm db:local`                    | Local PostgreSQL without Docker                    |

## Testing

| Package           | Tests                                                      |
| ----------------- | ---------------------------------------------------------- |
| `packages/shared` | 37 unit (schemas, date helpers in 5 timezones)             |
| `apps/web`        | 17 unit (API client, sorting without mutation, form ↔ API) |
| `apps/api`        | 23 unit + 108 integration against a real PostgreSQL        |

185 tests in total, all passing. Measured with `pnpm test` on Windows 10 / Node 22.20 /
PostgreSQL 18.4 (22 Oct 2026). The full run took about 24 s, almost all of it in the API
integration tests.

Integration tests go through HTTP (`fastify.inject`) and the real SQL. They cover every endpoint,
validation errors, the authorisation matrix, ordering under concurrency and collation, and one
regression test per bug found in the original version. They start a throwaway embedded
PostgreSQL, or use `TEST_DATABASE_URL` if set (e.g. a CI service container).

## Limitations and roadmap

- No authentication yet: single demo user (planned: accounts, sessions, TOTP MFA, invites, roles UI).
- No drag-and-drop, real-time sync or conflict detection yet.
- No CI, deployment, E2E tests or performance numbers yet.
- The web bundle is about 720 kB minified (223 kB gzip) with no code-splitting yet.
