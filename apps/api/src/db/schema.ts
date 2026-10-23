import { INVITE_ROLES, TASK_PRIORITIES, TASK_STATUSES, WORKSPACE_ROLES } from "@taskplanner/shared";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/*
 * Data model
 *
 *   users ──< memberships >── workspaces ──< boards ──< tasks
 *
 * - A workspace is the tenant boundary. Every read or write of a board or task is authorised by
 *   joining through `memberships` for the calling user (see services/authz.ts).
 * - Primary keys are random UUIDs (gen_random_uuid), so IDs can't be enumerated.
 * - Enum-like columns are `text` + CHECK rather than Postgres ENUM types: adding or removing a
 *   value is then a normal migration, and the allowed values come from the same constants as the
 *   Zod schemas in packages/shared.
 * - Deleting a workspace cascades to boards and tasks; deleting a user removes their memberships
 *   but keeps the content they created (created_by is set to NULL).
 */

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "));

/**
 * Text compared byte-wise. Fractional-index keys ("a0", "a0V", "a1") must sort by code point; a
 * locale collation such as en_US would order "a0V" and "a0v" differently and break the order.
 */
const binaryText = customType<{ data: string }>({
  dataType: () => 'text COLLATE "C"',
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Better Auth lower-cases emails on sign-up and sign-in; the lower(email) index also makes
    // uniqueness case-insensitive for rows written any other way (e.g. the seed).
    email: text("email").notNull(),
    displayName: text("display_name").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    // True only once the user has confirmed a TOTP code (see two_factors below).
    twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
    // Set only for "Try the demo" accounts: when the account (and its data) is deleted.
    demoExpiresAt: timestamp("demo_expires_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("users_email_lower_key").on(sql`lower(${t.email})`),
    // The cleanup job finds expired demo accounts without scanning real ones.
    index("users_demo_expires_at_idx")
      .on(t.demoExpiresAt)
      .where(sql`${t.demoExpiresAt} is not null`),
    check("users_email_check", sql`char_length(${t.email}) between 3 and 320`),
    check("users_display_name_check", sql`char_length(${t.displayName}) between 1 and 100`),
  ],
);

/*
 * Authentication tables, in the shape Better Auth expects (see auth/index.ts for the mapping).
 *
 * - sessions: one row per signed-in browser. The cookie holds a random token (signed with
 *   AUTH_SECRET); every request looks it up here, so deleting rows signs those browsers out
 *   immediately. That is what "log out everywhere" does.
 * - accounts: how a user can sign in. For email + password, provider_id = 'credential' and
 *   `password` holds the Argon2id hash (never the password). OAuth providers would add rows here.
 * - verifications: short-lived tokens for email verification and password reset.
 */
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("sessions_token_key").on(t.token),
    index("sessions_user_id_idx").on(t.userId),
  ],
);

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("accounts_provider_account_key").on(t.providerId, t.accountId),
    index("accounts_user_id_idx").on(t.userId),
  ],
);

/*
 * Multi-factor authentication (Better Auth two-factor plugin, configured in auth/index.ts).
 *
 * - secret: the TOTP shared secret, encrypted with AUTH_SECRET (authenticated encryption), so a
 *   leaked database alone doesn't let anyone generate codes.
 * - backup_codes: the one-time recovery codes, also encrypted; a used code is removed.
 * - verified: false between "enable" and the first correct code, so a mis-scanned QR code can't
 *   lock anyone out.
 * - failed_verification_count / locked_until: per-account lockout after repeated wrong codes.
 */
export const twoFactors = pgTable(
  "two_factors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    verified: boolean("verified").notNull().default(true),
    failedVerificationCount: integer("failed_verification_count").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
  },
  // One MFA record per user.
  (t) => [uniqueIndex("two_factors_user_id_key").on(t.userId)],
);

/*
 * Abuse limits. All three live in Postgres rather than process memory, so every API instance
 * sees the same counts and a restart doesn't reset them.
 *
 * - rate_limits: Better Auth's per-IP, per-endpoint request counters (key = "ip|path").
 * - sign_in_throttles: consecutive failed passwords per email address, for backoff. Keyed by
 *   the address typed (lower-cased), whether or not an account exists, so the throttle itself
 *   can't be used to find out which addresses are registered.
 * - email_send_log: when each kind of email last went to each address, to cap sends per
 *   recipient however many IPs ask (stops "email bombing" someone via reset/verify requests).
 */
export const rateLimits = pgTable("rate_limits", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

export const signInThrottles = pgTable("sign_in_throttles", {
  email: text("email").primaryKey(),
  failures: integer("failures").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  updatedAt: updatedAt(),
});

export const emailSendLog = pgTable(
  "email_send_log",
  {
    recipient: text("recipient").notNull(),
    kind: text("kind").notNull(),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.recipient, t.kind] })],
);

export const verifications = pgTable(
  "verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);

export const workspaces = pgTable(
  "workspaces",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check("workspaces_name_check", sql`char_length(btrim(${t.name})) between 1 and 100`)],
);

export const memberships = pgTable(
  "memberships",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: WORKSPACE_ROLES }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // The composite PK also serves "members of workspace X"; this index serves "workspaces of user Y".
    primaryKey({ columns: [t.workspaceId, t.userId] }),
    index("memberships_user_id_idx").on(t.userId),
    check("memberships_role_check", sql`${t.role} in (${inList(WORKSPACE_ROLES)})`),
  ],
);

/*
 * Invite links. An owner creates one per person; it grants a fixed role (editor or viewer, never
 * owner: ownership is given by promoting an existing member). The link carries a random token;
 * only its SHA-256 hash is stored, so the table can't be used to join anything. An invite is
 * pending until accepted, revoked or expired, and works once: accepting sets accepted_by/_at in
 * the same statement that checks it is still pending (see repositories/invites.ts).
 */
export const invites = pgTable(
  "invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    role: text("role", { enum: INVITE_ROLES }).notNull(),
    tokenHash: text("token_hash").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedBy: uuid("accepted_by").references(() => users.id, { onDelete: "set null" }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("invites_token_hash_key").on(t.tokenHash),
    index("invites_workspace_id_idx").on(t.workspaceId),
    check("invites_role_check", sql`${t.role} in (${inList(INVITE_ROLES)})`),
  ],
);

export const boards = pgTable(
  "boards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("boards_workspace_id_idx").on(t.workspaceId),
    check("boards_name_check", sql`char_length(btrim(${t.name})) between 1 and 100`),
  ],
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    boardId: uuid("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    status: text("status", { enum: TASK_STATUSES }).notNull(),
    priority: text("priority", { enum: TASK_PRIORITIES }).notNull(),
    // `mode: "string"` keeps the value as "YYYY-MM-DD" end to end; no JS Date, so no timezone.
    dueDate: date("due_date", { mode: "string" }),
    position: binaryText("position").notNull(),
    version: integer("version").notNull().default(1),
    // Who is responsible for the task. Must be a member of the board's workspace: the service
    // layer checks that when assigning, and removing a member clears their assignments (a
    // foreign key can't express "member of this task's workspace").
    assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Serves "tasks of a board in column order" and guarantees no two tasks share a slot.
    uniqueIndex("tasks_board_status_position_key").on(t.boardId, t.status, t.position),
    // Serves the calendar view (due dates within a month).
    index("tasks_due_date_idx").on(t.dueDate),
    // Serves clearing a removed member's assignments.
    index("tasks_assignee_idx").on(t.assigneeId),
    check("tasks_title_check", sql`char_length(btrim(${t.title})) between 1 and 200`),
    check("tasks_description_check", sql`char_length(${t.description}) <= 5000`),
    check("tasks_status_check", sql`${t.status} in (${inList(TASK_STATUSES)})`),
    check("tasks_priority_check", sql`${t.priority} in (${inList(TASK_PRIORITIES)})`),
    check("tasks_position_check", sql`${t.position} <> ''`),
    check("tasks_version_check", sql`${t.version} >= 1`),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type WorkspaceRow = typeof workspaces.$inferSelect;
export type BoardRow = typeof boards.$inferSelect;
export type TaskRow = typeof tasks.$inferSelect;

/*
 * Who has a board open: one row per open live connection (a user with two tabs has two rows).
 * Rows are written by whichever API instance holds the connection and read by all of them, so
 * every instance sees the same viewers. `last_seen_at` is refreshed by the instance's heartbeat;
 * rows that stop being refreshed (the instance crashed) are treated as gone and deleted.
 */
export const boardPresence = pgTable(
  "board_presence",
  {
    connectionId: uuid("connection_id").primaryKey(),
    boardId: uuid("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The API process holding the connection (random per process start). */
    instanceId: uuid("instance_id").notNull(),
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("board_presence_board_idx").on(t.boardId, t.lastSeenAt),
    index("board_presence_instance_idx").on(t.instanceId),
  ],
);

/*
 * Comments on a task. Timestamps are kept to the millisecond (precision 3), the same precision
 * as a JavaScript Date, so a (created_at, id) pagination cursor survives the round trip to the
 * client exactly. With Postgres's default microseconds, a cursor built from a Date would be
 * slightly off and pages could skip or repeat a comment.
 */
export const taskComments = pgTable(
  "task_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    // The comment outlives its author's account (shown as a former member).
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    editedAt: timestamp("edited_at", { withTimezone: true, precision: 3 }),
  },
  (t) => [
    // Serves "a page of this task's comments, newest first" (keyset pagination).
    index("task_comments_task_created_idx").on(t.taskId, t.createdAt, t.id),
    check("task_comments_body_check", sql`char_length(btrim(${t.body})) between 1 and 2000`),
  ],
);
export type CommentRow = typeof taskComments.$inferSelect;

/*
 * A board's activity log. Written by the services in the same transaction as the change it
 * describes, so it never records something that rolled back nor misses something that
 * committed. `data` holds the kind-specific details (shape: activityChangeSchema in
 * packages/shared). Millisecond timestamps, for the same exact-cursor reason as comments.
 */
export const boardActivity = pgTable(
  "board_activity",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    boardId: uuid("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    // SET NULL, not CASCADE: "deleted task X" must survive the task.
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    data: jsonb("data").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    // Serves "a page of this board's activity, newest first" (keyset pagination).
    index("board_activity_board_created_idx").on(t.boardId, t.createdAt, t.id),
    // Serves pruning old entries.
    index("board_activity_created_idx").on(t.createdAt),
  ],
);
export type ActivityRow = typeof boardActivity.$inferSelect;

/*
 * AI usage per day, for the spending limits (ai/budget.ts). `scope` is "user:<id>" for one
 * person's allowance or "all" for the whole server's. Days are UTC dates.
 */
export const aiUsage = pgTable(
  "ai_usage",
  {
    scope: text("scope").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    tokens: bigint("tokens", { mode: "number" }).notNull().default(0),
    requests: integer("requests").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.scope, t.day] })],
);

/*
 * Personal access tokens, for the MCP server (an AI assistant acting on someone's boards).
 * Only a SHA-256 hash of the token is stored; the token itself is shown once. A token can
 * only narrow what its owner may do: `scope` (read or write) and optionally one workspace.
 * Revoked tokens are kept (revoked_at set) so the list shows what existed and when it ended.
 */
export const personalAccessTokens = pgTable(
  "personal_access_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    /** The first characters, so people can tell their tokens apart. Not enough to use one. */
    tokenPrefix: text("token_prefix").notNull(),
    scope: text("scope", { enum: ["read", "write"] }).notNull(),
    workspaceId: uuid("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    index("personal_access_tokens_user_idx").on(t.userId),
    check(
      "personal_access_tokens_name_check",
      sql`char_length(btrim(${t.name})) between 1 and 100`,
    ),
    check("personal_access_tokens_scope_check", sql`${t.scope} in ('read', 'write')`),
  ],
);
export type PersonalAccessTokenRow = typeof personalAccessTokens.$inferSelect;
