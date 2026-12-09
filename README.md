# Task Planner

A **Kanban-style task planner**: boards with **To do → In progress → Done** columns, task
priorities with per-column priority sorting, due dates, and a **month calendar** of everything due.

This started as BSc coursework (React + Express + MySQL) and is being rebuilt step by step into a
production-grade, multi-user app. The original version is the first commit in this repository.

> **Status:** the foundation rebuild is complete, and **accounts** have landed: email +
> password with email verification, password reset, and two-step verification (TOTP). The data
> model and API are multi-tenant: shared workspaces with owner/editor/viewer roles and invite
> links, with authorisation on every request, and abuse limits on sign-in and email. A "Try the
> demo" button gives each visitor a throwaway account. Boards update live over WebSockets.
>
> **Live demo:** https://taskplanner.wonderfulgrass-882f13a2.uksouth.azurecontainerapps.io
> (Azure Container Apps, UK South). Click **Try the demo**: no sign-up.

---

## Features (implemented and tested)

- **Try the demo**: one click on the sign-in page creates a private, temporary account with sample
  boards (no sign-up, no email). It is deleted after 24 hours; a banner says when.
- **Accounts**: sign up with name, email and password, then confirm the address from the
  emailed link (you get your own workspace). Sign in, sign out, and **sign out of all devices**.
- **Password reset** by emailed link (single use, 1 hour). It signs out every device and sends a
  "password changed" notice.
- **Two-step verification**: set up an authenticator app by scanning a QR code, confirm with a
  code, and get 10 one-time recovery codes. Sign-in then needs the password plus a code. Recovery
  codes can be regenerated, and MFA turned off, after re-entering the password.
- **Workspaces**: create as many as you like and switch between them. Owners invite people with
  single-use links (as editor or viewer), change roles, remove members and delete the workspace;
  any member can leave. Viewers see boards and tasks read-only.
- **Boards**: create, rename, delete (deleting a board deletes its tasks), clear all tasks.
- **Tasks**: create, edit, delete. Each has a title, description, status, priority
  (`low`/`medium`/`high`) and an optional due date. Edits send only the fields that changed.
- **Live updates**: a board you have open shows other people's changes (new, edited, moved and
  deleted tasks, renames) as they happen, across API instances, and reconnects by itself.
- **Presence**: see who else has the board open.
- **Assignees**: give a task to one member of the workspace; their initials show on the card.
- **Comments** on tasks, live for everyone viewing the board. Authors can edit and delete their
  own; workspace owners can delete any.
- **Activity log** per board: who added, changed, moved or deleted what, live, in a side panel.
- **Describe a task in words** (optional, needs an Anthropic API key): "submit the report next
  Friday, high priority" fills in the new-task form for you to check and save. Tested against a
  stand-in provider; not yet run against the real API.
- **MCP server**: AI assistants that speak the Model Context Protocol (e.g. Claude Code) can list
  boards, read and search tasks, and add and move tasks, using a personal access token you
  create in settings (read-only or read-write, optionally one workspace, expiring, revocable).
- **Drag and drop** within and between columns, by mouse, touch or keyboard (Space to pick up,
  arrow keys to move, Space to drop), with screen-reader announcements.
- **Conflict detection**: if someone else changed a task since you opened it, your save is
  refused rather than silently overwriting their change.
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
| Auth     | Better Auth (sessions, sign-in flows, TOTP two-factor), Argon2id via @node-rs/argon2, qrcode.react  |
| Database | PostgreSQL 18, versioned SQL migrations (drizzle-kit)                                               |
| Web      | React 19, Vite 8, React Router 7, TanStack Query 5, React Hook Form, shadcn/ui (Radix + Tailwind 3) |
| Tooling  | pnpm workspaces, Vitest, ESLint 10 (type-aware) + Prettier, Docker / docker compose                 |

## Architecture

```
packages/shared   Zod schemas (request/response/error), constants, date helpers. Used by both apps.
apps/api          Fastify API
  src/auth/         Better Auth configuration, Argon2id password hashing
  src/http/         routes: schema + status code only; error handler; CSRF check; session lookup
  src/services/     use cases: authorisation and business rules (pure rules unit-tested)
  src/realtime/     change notifications (Postgres NOTIFY), listener, per-board rooms
  src/repositories/ SQL only (Drizzle); accept a db or a transaction
  src/db/           schema.ts, generated SQL migrations, migrate + seed scripts
apps/web          React SPA; typed API client that validates responses with the shared schemas
```

How it runs on Azure (`infra/main.bicep`):

```mermaid
flowchart LR
  browser["Browser<br/>React SPA"] -- "HTTPS + WebSocket" --> ingress["Container Apps ingress<br/>(TLS, 1-2 replicas)"]
  subgraph app["Container App: one replica"]
    nginx["nginx :8080<br/>static files, security headers"] -- "/api (localhost)" --> api["Fastify API :3000"]
  end
  ingress --> nginx
  api -- "SQL + LISTEN/NOTIFY<br/>(TLS)" --> pg[("PostgreSQL 18<br/>Flexible Server B1MS")]
  migrate["Job: migrate<br/>(each deploy)"] --> pg
  cleanup["Job: cleanup<br/>(nightly)"] --> pg
  gha["GitHub Actions<br/>(OIDC, no stored keys)"] -. "deploy" .-> app
  gha -. "start" .-> migrate
  ghcr["GHCR images<br/>(api, web)"] -. "pull" .-> app
```

**Why a separate SPA and API, not Next.js?** Real-time collaboration runs over
WebSockets, which needs long-lived connections. Serverless hosting handles those poorly. A
static SPA plus a long-running API keeps that simple and lets each part be hosted where it fits.

**Why PostgreSQL?** Strong constraints (CHECK, FK cascades, expression indexes),
row locking for safe ordering, pgvector for planned semantic search, and good managed free
tiers.

### Design decisions worth knowing

- **Authentication.** Better Auth handles the sign-in flows; passwords are hashed with
  **Argon2id** (OWASP parameters: 19 MiB, 2 passes). A session is a random token stored in the
  `sessions` table and sent as a signed cookie that is **HttpOnly**, **SameSite=Lax** and, in
  production, **Secure**. Every request looks the session up in the database (no cached session
  in the cookie), so signing out, or signing out of all devices, takes effect immediately.
- **Two-step verification.** TOTP per RFC 6238 (6 digits, 30 s, ±1 step for clock drift). The
  shared secret and recovery codes are encrypted at rest. MFA is enforced only after a code has
  been confirmed, so a mis-scanned QR code can't lock anyone out. With MFA on, a correct password
  creates no session, only a short-lived signed challenge cookie: 5 attempts per challenge, and
  10 wrong codes in a row lock MFA for the account for 15 minutes.
- **Email.** Verification is required before the first session. Sign-up and password reset
  answer identically whether or not an account exists (no account enumeration); the real owner
  gets an email instead. Reset tokens are random, single use, expire after an hour, and are
  stored hashed. Emails go out in the background (a console transport prints them locally;
  Resend in production), and user-supplied text in them is HTML-escaped.
- **Abuse limits.** Per-IP limits on the auth endpoints (e.g. 10 sign-in attempts a minute),
  counted in PostgreSQL so all API instances share them. Per-account backoff for password
  guessing spread across many IPs: after 5 wrong passwords, sign-in for that address pauses for
  1 minute, doubling up to 15 (a password reset lifts it; unknown addresses behave the same, so
  nothing is revealed). At most one verification/reset email per address per minute, claimed with
  a single atomic upsert. A per-IP ceiling on the JSON API runs before any session lookup. The
  client IP comes from the connection unless a trusted proxy is configured (`TRUST_PROXY`), so a
  forged `X-Forwarded-For` can't dodge the limits.
- **Demo accounts.** One shared demo login could be broken for everyone (change its password,
  turn on MFA) and visitors would see each other's changes, so each visitor gets their own
  account instead. It has an address on a reserved `.invalid` domain and no password, so the
  only way in is the session cookie set when it is created; credential changes are refused. The
  account and its session expire after 24 hours, and expired accounts and the workspaces they
  leave without an owner are deleted (on each new demo and by `pnpm db:cleanup`). Limits: 10
  demos per IP per hour and 500 live demo accounts.
- **Security headers.** helmet on the API; nginx serves the web app with a Content-Security-Policy
  that allows scripts only from its own origin (no inline scripts), and forbids framing.
- **CSRF.** Three layers: SameSite=Lax cookies; every cookie-carrying POST/PATCH/DELETE must
  have an `Origin` (or `Referer`) from the app's own origin (for `/api/auth` POSTs, with or
  without cookies, which also stops login CSRF); and bodies must be JSON, which
  HTML forms can't send and cross-site scripts can't send without a CORS preflight we refuse.
- **Tenancy and authorisation.** `users ──< memberships >── workspaces ──< boards ──< tasks`.
  Every service method loads the target _together with the caller's role_ and calls
  `authorize()`. A non-member gets **404** (so IDs from other tenants aren't confirmed to exist).
  A member without the right role gets **403**: writes need `editor`, managing the workspace
  needs `owner`. Every workspace-scoped endpoint is tested against unauthenticated, other-tenant,
  viewer, editor and owner callers. The role table lives in the shared package, so the UI hides
  exactly what the API forbids.
- **Workspace safety.** A workspace always keeps at least one owner. Role changes lock the
  workspace row before reading anything, so two owners demoting each other at once can't leave it
  ownerless (tested by forcing that interleaving).
- **Invite links.** Single use, 7 days, never grant owner. The token (256 random bits) is stored
  only as a SHA-256 hash, and travels in the URL fragment (`/invite#…`), which browsers never send
  to a server, so it stays out of logs and Referer headers. Accepting is one conditional update,
  so two people racing for the same link can't both get in (also tested by forcing the race).
- **Dates.** A due date is a calendar date, not an instant. It is a Postgres `date`, sent as
  `"YYYY-MM-DD"` and never turned into a JS `Date` on the server. The client converts using local
  calendar fields. This fixes the original's off-by-one-day bug across timezones (tested in five
  timezones from UTC−11 to UTC+14). Timestamps are ISO-8601 UTC.
- **Ordering.** Tasks carry a fractional-index `position` key (`COLLATE "C"`, so it sorts byte-wise
  under any database locale), unique per `(board, status)`. Appends lock the board row, so
  concurrent creates can't collide. A drag-and-drop move names its new neighbour
  ("after task X"); the server writes one key between the neighbours' keys, so a move updates
  exactly one row.
- **Optimistic locking.** Every task write carries the `version` the client saw. The UPDATE only
  applies `WHERE version = <that>` (and bumps it), so of two edits from the same version exactly
  one wins and the other gets **409** (tested by forcing the interleaving with a held row lock).
  The board updates optimistically while a move is in flight and rolls back if it is refused.
- **Partial updates.** `PATCH /tasks/:id` changes only the fields sent. The original `PUT` wrote
  `NULL` into every field that was omitted.
- **Real-time.** Each open board keeps a WebSocket (`/api/v1/boards/:id/live`). Services send a
  Postgres `NOTIFY` inside the write's transaction; Postgres delivers it only if the transaction
  commits, and every API instance `LISTEN`s, so events are never sent for rolled-back writes and
  reach clients on any instance (both tested). Events carry the full new state and are applied
  by `version`, so duplicates or echoes of your own change are harmless. The handshake needs a
  session, our `Origin` (blocking cross-site WebSocket hijacking) and read access; open
  connections are re-checked when the user's role changes, and every 30 s otherwise.
- **Presence.** One row per open board connection in Postgres, announced with the same
  `NOTIFY` path, so every API instance shows the same viewers. Each instance refreshes its rows
  on a heartbeat; rows nobody refreshes (a crashed instance) stop counting after a minute and
  are deleted. A connection that closes while it is still being set up (checking board access)
  is dropped before any row is written; otherwise its row would never be removed, because its
  own instance keeps refreshing it.
- **Assignees.** One per task, and only a current member of the task's workspace (checked in the
  service, since a foreign key can't say "member of this workspace"). Removing a member clears
  their assignments in that workspace in the same transaction. The membership check takes a
  shared row lock, so an assignment racing that member's removal either finishes first and is
  cleared, or sees them gone (tested by forcing the interleaving).
- **Comments.** Plain text (rendered as text, never HTML). Writing needs edit access; only the
  author edits; the author or an owner deletes. The same rule functions in the shared package
  drive the API checks and which buttons the UI shows. Threads page backwards with a keyset
  cursor on `(created_at, id)` rather than OFFSET, so paging stays fast and new comments can't
  cause repeats or gaps (tested with ten comments in the same millisecond).
- **Activity log.** Written by the services inside each change's own transaction, so it never
  records a change that rolled back nor misses one that committed. Entries keep a snapshot of
  what they need (e.g. a deleted task's title); their per-kind shape is a Zod union in the
  shared package. Kept for 90 days.
- **AI task entry.** The model (Claude, via structured outputs) only reads the note into fields;
  the API works out due dates with plain calendar code (LLMs are unreliable at date arithmetic),
  validates the result like any other input, and never saves anything: the person confirms. The
  note is fenced as data in the prompt and can't close its fence. Daily token and request limits
  per user and for the whole server are reserved atomically before each call, so concurrent
  requests can't overspend (tested). Off, and hidden, without a key.
- **MCP server and personal access tokens.** Stateless Streamable HTTP at `/api/mcp` (official
  MCP SDK), so any instance can answer. Tokens are stored only as SHA-256 hashes, shown once,
  and can only narrow their owner's access: every tool runs through the same services as the
  web app, so a viewer's write token still can't write. Tokens work only on the MCP endpoint and
  can't create tokens; the endpoint ignores cookies and refuses foreign origins.
- **Accessibility.** Drag and drop works from the keyboard, with each step announced to screen
  readers. Colours meet WCAG AA contrast in both themes, checked by axe in the end-to-end tests;
  that check found and fixed several real problems (dark-mode error text was 2.0:1).
- **Errors.** Every non-2xx response is `{ "error": { "code", "message", "details"? } }`.
  Validation details name the field (`body.title`). Unexpected errors are logged with the request
  ID and returned as a generic 500.

## API overview

Authentication endpoints are served by Better Auth under `/api/auth` (`POST /sign-up/email`,
`/sign-in/email`, `/sign-out`, `/revoke-sessions`, `/send-verification-email`,
`/request-password-reset`, `/reset-password`, `/two-factor/enable`, `/two-factor/verify-totp`,
`/two-factor/verify-backup-code`, `/two-factor/generate-backup-codes`, `/two-factor/disable`;
`GET /get-session`, `/verify-email`, `/reset-password/:token`), plus `POST /demo/start`. Every `/api/v1` endpoint
requires a session cookie (401 otherwise).

Base URL `/api/v1`. Interactive docs: `http://localhost:3000/api/docs/` (OpenAPI JSON at
`/api/docs/openapi.json`).

| Method   | Path                                               | Description                                                               |
| -------- | -------------------------------------------------- | ------------------------------------------------------------------------- |
| `GET`    | `/me`                                              | Current user and their workspaces + roles                                 |
| `POST`   | `/workspaces`                                      | Create a workspace (you become owner)                                     |
| `PATCH`  | `/workspaces/:workspaceId`                         | Rename (owner)                                                            |
| `DELETE` | `/workspaces/:workspaceId`                         | Delete with everything in it (owner)                                      |
| `GET`    | `/workspaces/:workspaceId/members`                 | Members and roles                                                         |
| `PATCH`  | `/workspaces/:workspaceId/members/:userId`         | Change a role (owner)                                                     |
| `DELETE` | `/workspaces/:workspaceId/members/:userId`         | Remove (owner) or leave (yourself)                                        |
| `GET`    | `/workspaces/:workspaceId/invites`                 | Pending invites (owner)                                                   |
| `POST`   | `/workspaces/:workspaceId/invites`                 | Create an invite link (owner)                                             |
| `DELETE` | `/workspaces/:workspaceId/invites/:inviteId`       | Revoke an invite (owner)                                                  |
| `POST`   | `/invites/preview`, `/invites/accept`              | Inspect / accept a link `{ token }`                                       |
| `GET`    | `/workspaces/:workspaceId/boards`                  | List boards                                                               |
| `POST`   | `/workspaces/:workspaceId/boards`                  | Create a board `{ name }`                                                 |
| `GET`    | `/workspaces/:workspaceId/tasks?dueFrom=…&dueTo=…` | Tasks due in a date range (calendar)                                      |
| `GET`    | `/boards/:boardId`                                 | Get a board                                                               |
| `PATCH`  | `/boards/:boardId`                                 | Rename `{ name }`                                                         |
| `DELETE` | `/boards/:boardId`                                 | Delete board and its tasks (204)                                          |
| `GET`    | `/boards/:boardId/tasks`                           | Tasks in column order                                                     |
| `POST`   | `/boards/:boardId/tasks`                           | Create a task                                                             |
| `POST`   | `/boards/:boardId/tasks/draft`                     | AI: note → draft task (nothing saved)                                     |
| `GET`    | `/features`                                        | `{ ai }`: optional features available                                     |
| `GET`    | `/tokens`                                          | Your personal access tokens (no secrets)                                  |
| `POST`   | `/tokens`                                          | Create `{ name, scope, workspaceId?, expiresInDays? }` (token shown once) |
| `DELETE` | `/tokens/:tokenId`                                 | Revoke                                                                    |
| `DELETE` | `/boards/:boardId/tasks`                           | Clear the board → `{ deletedCount }`                                      |
| `GET`    | `/tasks/:taskId`                                   | Get a task                                                                |
| `PATCH`  | `/tasks/:taskId`                                   | Update some fields (`version` required)                                   |
| `POST`   | `/tasks/:taskId/move`                              | Drag and drop `{ version, status, afterId }`                              |
| `GET`    | `/boards/:boardId/activity?before=&limit=`         | Activity log, newest first                                                |
| `GET`    | `/tasks/:taskId/comments?before=&limit=`           | A page of comments, oldest first                                          |
| `POST`   | `/tasks/:taskId/comments`                          | Comment `{ body }` (write access)                                         |
| `PATCH`  | `/comments/:commentId`                             | Edit your own comment                                                     |
| `DELETE` | `/comments/:commentId`                             | Delete (author or owner)                                                  |
| `DELETE` | `/tasks/:taskId`                                   | Delete (204)                                                              |

Live updates: `GET /api/v1/boards/:boardId/live` (WebSocket). The server sends JSON events
(`task.upserted`, `task.deleted`, `board.updated`, `board.deleted`, `board.cleared`, `resync`,
`comment.upserted`, `comment.deleted`, `activity.added`, `presence`;
schemas in `packages/shared/src/events.ts`) and closes with 4401 when the session ends or 4404
when access to the board ends.

MCP: `POST /api/mcp` with `Authorization: Bearer <personal access token>` (Streamable HTTP,
stateless). Tools: `list_boards`, `get_board`, `search_tasks`, `create_task`, `move_task`.

Probes: `GET /healthz` (process up) and `GET /readyz` (database reachable, else 503).

## Getting started

Prerequisites: Node.js ≥ 22.12 and pnpm 10 (`corepack enable` or `npm i -g pnpm@10`).

```bash
pnpm install
cp .env.example .env
```

In `.env`, set `AUTH_SECRET` (at least 32 characters, e.g. the output of
`openssl rand -base64 32`) and `DEMO_USER_PASSWORD` (12+ characters) for the seeded demo login.
Optionally set `ANTHROPIC_API_KEY` to turn on AI task entry (it is off and hidden without one).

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

Open http://localhost:5173 and create an account (the confirmation email, with its link, is
printed in the `pnpm dev` terminal), click **Try the demo**, or sign in as
`demo@taskplanner.local` with your `DEMO_USER_PASSWORD`. The Vite dev server proxies `/api` to
the API on port 3000, so the session cookie is same-origin. `pnpm db:seed` gives the demo user the original sample data
(2 boards, 20 tasks, due May–June 2024) and can be re-run to reset it.

The full stack also has Dockerfiles and a compose file (`docker compose up --build`: web on :8080,
API on :3000, migrations run first). Neither container runs as root: the API image runs as
`node`, and the web image is NGINX's unprivileged variant listening on 8080, with the address it
proxies `/api` to set by `API_UPSTREAM` (default `api:3000`). CI starts this stack on every pull
request, checks it through nginx and scans it (see CI and security checks).

## Deployment (Azure)

`infra/main.bicep` defines the Azure resources: one Container App running nginx and the API
together (one origin, as locally), a migrations job that the deploy runs before the app moves
to the new image, a nightly cleanup job, and PostgreSQL 18 on a Flexible Server. `.github/workflows/deploy.yml`
deploys each commit on `main` that passes CI, signing in to Azure with GitHub's OIDC tokens (no
stored Azure credentials). Each deploy runs the template twice: first with the app left on the
image it is running (only the migrations job changes), then, once the migrations job has
succeeded, with the app on the new image. So new code never meets the old schema. The workflow
then waits for the new revision to be running and healthy (failing fast and printing the logs if
it isn't) and smoke-tests it through the public URL. Setup and costs:
[infra/README.md](infra/README.md).

Monitoring costs nothing: a scheduled GitHub Actions workflow checks the live site every 15
minutes (a failed run emails the owner), and Azure metric alerts email on any 5xx response or
container restart.

Live since 8 Dec 2026 at the URL above. One replica is always running, because a start from zero
took about 30 s (measured below); a second starts under load. That costs roughly $14 a month;
everything else is inside Azure's free amounts (costs: [infra/README.md](infra/README.md)). An
open board tab disconnects its live connection after a minute in the background, so a
forgotten tab doesn't keep a second replica, or a scaled-to-zero deployment, awake. Until a
domain is verified for email, the deployment runs as a demo: emails (and their links) go to the
API's log, so new sign-ups can't be confirmed and visitors use the demo button.

Migrations take a PostgreSQL advisory lock, so two runs can't interleave (for example the deploy's
job and a manual run; an earlier version ran them in every starting replica): without it, two concurrent runs on an empty database failed (`duplicate key value violates
unique constraint "pg_type_typname_nsp_index"` on `CREATE TABLE "boards"`); with it, three
concurrent runs apply each migration once (`test/migrate.test.ts`).

## Scripts (repo root)

| Command                                     | Purpose                                            |
| ------------------------------------------- | -------------------------------------------------- |
| `pnpm dev`                                  | API (watch mode) + web dev server                  |
| `pnpm build`                                | Build every package                                |
| `pnpm lint` / `pnpm format:check`           | ESLint (type-aware) / Prettier                     |
| `pnpm typecheck`                            | `tsc --noEmit` in every package                    |
| `pnpm test`                                 | All unit and integration tests                     |
| `pnpm test:coverage`                        | The same, with a coverage report per package       |
| `pnpm test:e2e`                             | Browser end-to-end tests (Playwright, Chromium)    |
| `pnpm --filter @taskplanner/web lighthouse` | Lighthouse on the production build (after `build`) |
| `pnpm db:generate --name <change>`          | New SQL migration from `apps/api/src/db/schema.ts` |
| `pnpm db:migrate` / `pnpm db:seed`          | Apply migrations / load (or reset) demo data       |
| `pnpm db:cleanup`                           | Delete expired demo accounts and old limit records |
| `pnpm db:local`                             | Local PostgreSQL without Docker                    |
| `k6 run load/board.k6.js`                   | Load test (needs k6; see Performance)              |

## Testing

| Package           | Tests                                                                       |
| ----------------- | --------------------------------------------------------------------------- |
| `packages/shared` | 70 unit (schemas, permissions, date helpers in 5 timezones)                 |
| `apps/web`        | 58 unit (API client, sorting without mutation, form ↔ API, live connection) |
| `apps/api`        | 88 unit + 396 integration against a real PostgreSQL                         |

612 tests in total, all passing (`pnpm test`; Windows 10, Ryzen 5 5600X, Node 22.20, PostgreSQL
18.4; 9 Dec 2026). The run took 201 s, almost all of it in the API integration tests.

**Coverage** (`pnpm test:coverage`, Vitest with V8 coverage; 9 Dec 2026). Every source file
counts, including files no test imports:

| Package           | Lines | Branches | What it means                                                                                                                                              |
| ----------------- | ----: | -------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared` |  100% |     100% | Mostly declarative schemas, so this is easier to reach than it looks                                                                                       |
| `apps/api`        | 91.4% |    83.0% | Unit and integration tests together                                                                                                                        |
| `apps/web`        | 15.0% |    13.9% | Unit tests only: the logic in `src/lib` is tested (47.8% of its lines); components and pages are covered by the browser tests, which this figure can't see |

Most of the API's uncovered lines are start-up scripts (`server.ts`, `migrate.ts`) and the
column definitions in `db/schema.ts`; the realtime listener's reconnect path is the main piece
of logic not reached. Each package has thresholds just under these figures, so a change that
lowers coverage fails the run.

**End-to-end** (`pnpm test:e2e`, Playwright with Chromium; 9 tests, about 43 s including
start-up). On 5 Dec 2026 the two-browser test failed in 6 of 16 runs; the cause was a real
presence bug (a connection closed during set-up was never removed; see Presence above), now
fixed with a regression test. After the fix: the two-browser test passed 12 times in a row
(`--repeat-each 12`), and the full suite passed. Playwright starts its own API on a
throwaway database and its own web server, so it doesn't touch a running dev setup. The tests
sign up and confirm an email through the pages, set up two-step verification and sign in with a
code, try the demo, drag tasks with the mouse and move them with the keyboard (including into an
empty column, waiting for each screen-reader announcement), and run two separate browsers as two
people on one board to check presence and live updates. They also run axe-core accessibility
checks (WCAG 2.1 A and AA) on the main pages, dialogs and error states in both themes. Before
the first run: `pnpm --filter @taskplanner/web exec playwright install chromium`.

Integration tests go through HTTP (`fastify.inject`) and the real SQL. They cover every endpoint,
validation errors, the authorisation matrix, ordering under concurrency and collation, and one
regression test per bug found in the original version. Authentication tests use real session
cookies: cookie attributes, password hashing, sign-out and revoke-all, forged and expired
sessions, and CSRF rejection. Two-step verification tests compute real TOTP codes from the
enrolment URI: enrolment, MFA sign-in, attempt limits, account lockout, and single-use recovery
codes. Email tests read links out of an in-memory outbox and follow them: verification (once
only, tampered, expired), enumeration-safe sign-up and reset, single-use and expiring reset
tokens, and open-redirect checks. Workspace tests cover roles, the last-owner rule and invites,
including two race conditions forced deterministically by holding row locks from a second
connection. Abuse-limit tests switch the limits on and check the 429s, the per-account backoff
schedule, a forged `X-Forwarded-For`, a trusted proxy, and five parallel reset requests sending
one email. Task tests force two edits from the same version to race (one 200, one 409) and
cover drag-and-drop moves, including two drops into the same gap at once. Live-update tests
open real WebSocket connections: handshake checks, every event type, no event for a rolled-back
transaction, delivery from a second API instance, closing on lost access or session, and
presence (including a crashed instance's viewers expiring). Assignee tests include assigning
someone while they are being removed from the workspace. Comment tests cover the permission
rules and paging through comments that share a timestamp. Activity tests check what each
change records, and that refused changes record nothing. AI tests use a stand-in provider (no
network, no cost) and cover the spending limits, including many requests at once; the Anthropic
provider itself is tested by giving the real SDK canned HTTP responses (refusals, answers cut
off, rate limits, outages, unreachable network). MCP tests
connect with the official MCP client over HTTP and check token limits against every tool. Demo tests cover isolation between
visitors, the expiry, what a demo account may not do, and that cleanup deletes only demo data.
They start a throwaway embedded PostgreSQL, or use `TEST_DATABASE_URL` if set (as CI does,
with a PostgreSQL service container; that path was also run locally against a separately
started server: all 394 passed in 3 of 4 runs; one run had a single failure that wasn't captured and hasn't recurred).

## Performance

Measured on the production build (5 Dec 2026, Windows 10, Node 22.20).

**Bundle size.** Each page is its own chunk, loaded when first visited, so heavy libraries come
only with the pages that use them (drag and drop with the board, the date picker with the task
form, QR codes with two-step setup). What a first visit downloads, gzipped:

| Page                        | JavaScript |    CSS |
| --------------------------- | ---------: | -----: |
| Board                       |   268.4 kB | 6.2 kB |
| Home (calendar)             |   248.1 kB | 6.2 kB |
| Sign-in                     |   205.2 kB | 6.2 kB |
| Smallest (accept an invite) |   178.5 kB | 6.2 kB |

About 140 kB of every page is the shared base: React, the router, React Query and Zod (every
API response is validated against the shared schemas). `pnpm build` fails if a page goes over
its budget (220 kB; 260 kB for home, 280 kB for the board), computed from Vite's manifest by
`apps/web/scripts/check-bundle-size.mjs`. Before splitting, everything was one 905 kB file
(283 kB gzipped) that every page downloaded.

**Lighthouse** 13.7 (`apps/web/scripts/lighthouse.mjs`): the sign-in page signed out, then the
home page and a board signed in as a demo visitor, against the real API. Lighthouse's default
mobile settings (a mid-range phone on throttled 4G, simulated), three runs per page, median:

| Page    | Performance | Accessibility | Best practices | SEO |    LCP |   CLS |
| ------- | ----------: | ------------: | -------------: | --: | -----: | ----: |
| Sign-in |         100 |           100 |            100 | 100 | 761 ms |     0 |
| Home    |         100 |           100 |            100 | 100 | 757 ms |     0 |
| Board   |         100 |           100 |            100 | 100 | 759 ms | 0.001 |

The script fails below 90 for performance and 100 for the others. Fixes it led to: a meta
description and `robots.txt`, and the signed-in layout waiting for the account before drawing
(the demo banner arriving late pushed the board down: layout shift 0.104 before, 0.001 after).

**Load test** (k6 2.4.0, `load/board.k6.js`; 8 Dec 2026). Three scenarios at once:

- **API users**: each in their own workspace, loading a board as the page does (`/me`, the
  board list, the board's tasks) and then editing or moving a task, with a 1 s pause between
  rounds. Ramped up over 30 s, then held for 2 minutes.
- **Listeners**: 20 users with one shared board open over its WebSocket.
- **Writer**: that board's owner edits a task twice a second, writing the send time into it.
  Each listener records how long the change took to arrive: the request, the database commit,
  PostgreSQL `NOTIFY`, and the push to every open socket.

Users are throwaway demo accounts created before the timed part. Rate limits are off for the
run (every virtual user comes from one IP). Run on one machine (AMD Ryzen 5 5600X, 6 cores /
12 threads, 32 GB, Windows 10, Node 22.20): the production build of the API (`node
dist/server.js`) called directly, PostgreSQL 18 from `pnpm db:local`, and k6 itself, all
competing for the same CPUs. No network between them, so this measures the server, not a
user's connection.

| API users | Requests | Failed | API p50 | API p95 | API p99 | Fan-out p50 | Fan-out p95 | Delivered      |
| --------: | -------: | -----: | ------: | ------: | ------: | ----------: | ----------: | -------------- |
|        50 |   27,104 |      0 |  2.8 ms |  8.6 ms | 16.2 ms |        5 ms |       10 ms | 5,620 of 5,620 |
|       200 |  101,145 |      0 | 13.5 ms | 50.8 ms |  166 ms |       23 ms |       68 ms | 5,600 of 5,600 |

"Delivered" is changes received by listeners against writes × 20 listeners: none were lost.
At 200 users the API served 638 requests a second. A handful of task edits got a 409 (two
virtual users sharing an account raced; 1 and 2 respectively), which the test counts as a
correct answer.

The same script against the production containers (nginx → API → PostgreSQL 18, from
`docker compose`) on a GitHub-hosted runner, from the manual "Load test" workflow (8 Dec 2026,
run 48072229051; AMD EPYC 9V45, 4 vCPUs, 16 GB, Ubuntu 24.04; k6 on the same runner), with the
defaults of 50 API users, 20 listeners and a 2-minute hold:

| API users | Requests | Failed | API p50 | API p95 | API p99 | Fan-out p50 | Fan-out p95 | Delivered      |
| --------: | -------: | -----: | ------: | ------: | ------: | ----------: | ----------: | -------------- |
|        50 |   26,979 |      0 |  4.0 ms | 11.3 ms | 21.1 ms |        7 ms |       15 ms | 5,600 of 5,600 |

This is a different machine from the local run, and it goes through nginx and Docker's
networking, so the two tables aren't a like-for-like comparison of either factor.

**Live deployment** (Azure Container Apps, UK South; 8 Dec 2026). From a home broadband
connection in the UK (Windows 10), with rate limits on as in production:

- **Latency**: `load/board.k6.js` with 1 API user, 2 listeners and 1 write a second for 2 minutes
  (kept under the 300 requests a minute per-IP limit). 0 of 555 requests failed, and all 242
  expected deliveries arrived.

  | API p50 | API p95 | API p99 | Fan-out p50 | Fan-out p95 | Fan-out p99 |
  | ------: | ------: | ------: | ----------: | ----------: | ----------: |
  |   31 ms |   64 ms |  110 ms |       43 ms |       59 ms |      221 ms |

  For scale: a TCP round trip to the region took about 12 ms and a new TLS connection about
  35 ms more (curl, 5 samples). Most of the time is the network, not the server.

- **Idle WebSockets**: the ingress documents a 240 s request timeout. A board socket with no
  client traffic stayed open for the full 10-minute test (19 server pings, one every 30 s), then
  closed normally, so quiet boards aren't disconnected.

- **Cold start** (why the app is always on): with the app scaled to zero, the first
  `GET /api/v1/me` after 10 idle minutes took 31.3 s, 27.3 s and 32.4 s (curl, 8 Dec), and
  29.0 s after a night idle, then 22.0 s and 22.2 s after 10 idle minutes (9 Dec), following
  two fixes: readiness checked every second, and migrations moved out of every replica's start-up
  into a job run once per deploy. The platform's system log for the 29.0 s start: ~2 s to schedule the replica, 5.4 s pulling the images (API 107 MB,
  web 23 MB, in parallel), 6.1 s before the containers were created, then ~14 s for the API to
  load and pass its readiness check on 0.25 vCPU (it listens after ~2.5 s on one desktop core,
  ~2.3 s of that loading libraries). Warm requests took 0.11 s.

## CI and security checks

GitHub Actions workflows in `.github/`. All of them passed on 5 Dec 2026 (GitHub's
`ubuntu-24.04` runners), on the second run: the first run of the compose stack found a bug, since
fixed (the migration step required the auth secret).

- **CI** (`ci.yml`, every pull request and push to `main`), four jobs in parallel:
  - lint, format, typecheck, `pnpm audit`, all unit and integration tests with coverage (against
    a PostgreSQL 18 service container), and the build with its size budget;
  - the browser tests;
  - Lighthouse with its score floors;
  - the production containers: `docker compose up --build`, a smoke test through nginx, then an
    OWASP ZAP baseline scan (passive). Rules for the protections the app deliberately has
    (CSP, clickjacking headers, nosniff, cookie flags, no version leaks) are set to fail the
    job (`.zap/rules.tsv`); other warnings are reported. The smoke test also checks that
    neither container runs as root. On `main`, the images that were just tested are pushed to
    GitHub Container Registry as `ghcr.io/rnm35/task-planner-api` and `-web`, tagged with the
    commit SHA and `latest`. The smoke test also checks nginx's security headers on `/`.
- **CodeQL** (`codeql.yml`): the `security-extended` queries on the TypeScript and on the
  workflows, on pull requests, on `main` and weekly.
- **Deploy** (`deploy.yml`, after CI passes on `main`, or by hand for a given commit): signs in
  to Azure with OIDC, previews the change, runs the migrations job, moves the app to the new
  images, waits for a healthy revision and smoke-tests the public URL (see Deployment).
- **Uptime** (`uptime.yml`, every 15 minutes): checks the live site from outside; a failed run
  emails the owner.
- **Load test** (`load-test.yml`, started by hand): the Docker stack with rate limits off,
  then the k6 script through nginx, with user counts and duration as inputs. It records the
  runner's hardware and uploads k6's summary. First run: see Performance.
- **Dependabot** (`dependabot.yml`): weekly update PRs for npm, Actions, Docker base images and
  compose (minor and patch updates grouped). Actions are pinned to commit SHAs, since a tag can
  be moved.

`main` is protected: every change goes through a pull request whose CI and CodeQL checks must
pass on a branch up to date with `main`, with no force pushes, and the rules apply to admins
too.

Results of that run:

| Check                     | Time  | Result                                                        |
| ------------------------- | ----- | ------------------------------------------------------------- |
| Lint, types, tests, build | 2m26s | All pass (unit and integration against the service container) |
| Browser tests             | 1m34s | 9 of 9                                                        |
| Lighthouse                | 1m31s | 100 in every category on all three pages, as measured locally |
| Containers, smoke, ZAP    | 3m34s | ZAP: 64 rules pass, 0 fail, 7 warnings (below)                |
| CodeQL                    | 1m11s | No alerts                                                     |

The ZAP warnings, and why they stay warnings: `style-src 'unsafe-inline'` in the CSP (deliberate: the
dialog and menu components inject style tags, and styles can't run code; see
`apps/web/security-headers.conf`); no `Cross-Origin-Embedder-Policy` header (cross-origin isolation; a
candidate to add); comments and base64-looking strings in the bundled JavaScript (library code
and hashed file names); cacheable content and "modern web application" (informational); and
`Sec-Fetch-Dest` missing, which describes ZAP's own requests rather than the app.

**Dependency audit** (`pnpm audit`, 5 Dec 2026). It found 16 advisories (1 critical, 5 high), all
fixed by upgrading react-router, ws, ESLint and typescript-eslint, and refreshing transitive
versions (hono, cross-spawn, minimatch) within their existing ranges. One moderate advisory
remains: an old esbuild inside `drizzle-kit` (the migration generator, a dev tool), affecting
esbuild's development server, which drizzle-kit doesn't run
([GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99)). CI fails on high or
critical advisories.

## Limitations and roadmap

- No passkeys yet.
- Expired demo accounts are refused at once and deleted whenever a new demo starts; on Azure a
  job is also scheduled nightly to sweep them, while locally nothing schedules `pnpm db:cleanup`.
- The JSON API's per-IP limit is counted in memory, so each API instance counts separately (the
  auth limits are shared through PostgreSQL).
- Invites are shareable links only; they aren't emailed yet.
- Email delivery through Resend is implemented and unit-tested against a mocked API, but hasn't
  been run against a real Resend account yet.
- A TOTP code that has just been accepted could be reused within its ~90-second window. Doing so
  also requires the password, and is capped by the attempt limits.
- A change to someone's access (a new role, or removal from a workspace) is enforced by the API
  at once, and their open board's live connection is re-checked on its next ping, but the page
  they have open keeps showing the old role's controls until it reloads or a request is
  refused.
- The deployment emails nothing yet (no verified domain): sign-up and reset links go to the
  server log, so only the demo button works there. The AI task entry is off there (no API key).
- One replica is always on to avoid a ~22-30 s cold start (about $14 a month); scaled to zero it
  would be free but slow on a first visit.
- Monitoring is uptime checks and metric alerts only: no request tracing (Application Insights),
  whose background exports could stop Azure billing the idle replica at its cheaper rate.
- The high-load numbers come from one machine with no network in between; the live numbers are
  from a light load only (the free tier and the rate limits).
- End-to-end tests run in Chromium only, against the dev server rather than the production
  build. Lighthouse runs against `vite preview`, so it doesn't see nginx's compression, caching
  or security headers.
- AI task entry hasn't been run against the real Claude API yet, and there is no accuracy
  evaluation for it yet.
- The MCP server takes personal access tokens only (no OAuth sign-in), and hasn't been tried
  from a real assistant yet, only from the MCP SDK's client.
