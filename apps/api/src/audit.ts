import type { AuditChange, AuditEvent } from "@livery/contract";
import { and, desc, eq, gte, isNull, ne, or, sql } from "drizzle-orm";
import type { Context } from "hono";
import type { AppEnv, ImpliedWrite } from "./context.ts";
import type { WorkspaceTx } from "./db/client.ts";
import { auditEvents } from "./db/schema.ts";

/**
 * What an audit row says about a write beyond who made it and where (docs/adr/0025): its request
 * body, and for a draft write the value before and after.
 */
export interface AuditDetail {
  body: AuditEvent["body"];
  change: AuditEvent["change"];
}

/**
 * Body fields never recorded: payloads (a test send's `data`, a Template's `sample`) and the
 * people an email is sent to from the editor (`recipients`, whose addresses the Sent log keeps
 * only 30 days, docs/adr/0052) are recipient data, and the rest are secrets in case a route ever
 * takes one. Responses aren't
 * recorded at all, so a new key's secret never is.
 */
const UNRECORDED_FIELDS = new Set([
  "data",
  "sample",
  "recipients",
  "password",
  "secret",
  "token",
  // A Provider connection's secrets (docs/adr/0051).
  "apiKey",
  "accessKeyId",
  "secretAccessKey",
]);

/**
 * A draft route reports the value it replaced and the value it stored (null: none), so the audit log shows exactly what an agent changed.
 */
export function recordChange(
  c: Context<AppEnv>,
  before: string | null | undefined,
  after: string | null,
): void {
  c.set("auditChange", { before: before ?? null, after });
}

/**
 * A write that changed other drafts as well as its own (a Body design removing the Element
 * Slots it no longer uses) reports each, so the audit log shows them as their own entries, and
 * the drafts review knows who removed them.
 */
export function recordImpliedWrites(c: Context<AppEnv>, writes: readonly ImpliedWrite[]): void {
  if (writes.length > 0) c.set("auditImplied", [...(c.get("auditImplied") ?? []), ...writes]);
}

/** The drafts a write that has run changed besides its own. */
export function impliedWrites(c: Context<AppEnv>): readonly ImpliedWrite[] {
  return c.get("auditImplied") ?? [];
}

/** Reads the detail of a write that has run: its validated body, and any change. */
export function auditDetail(c: Context<AppEnv>): AuditDetail {
  const change: AuditChange | undefined = c.get("auditChange");
  return {
    body: change ? null : recordedBody(validated(c, "json")),
    change: change ?? null,
  };
}

/** What a route's validator accepted (unknown fields already stripped), if it has one. */
function validated(c: Context<AppEnv>, target: "json"): unknown {
  const request = c.req as unknown as { valid(target: "json"): unknown };
  return request.valid(target);
}

function recordedBody(body: unknown): AuditEvent["body"] {
  if (!isRecord(body)) return null;
  const kept = Object.entries(body).filter(([field]) => !UNRECORDED_FIELDS.has(field));
  return kept.length > 0 ? Object.fromEntries(kept) : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type AuditRow = typeof auditEvents.$inferInsert;

/**
 * How long after a person's last save of a field their next save of it still joins that entry.
 * Autosave writes a draft at every pause in typing; one entry per field per stretch of editing
 * keeps the log readable (docs/adr/0025).
 */
export const COALESCE_WINDOW_MS = 5 * 60_000;

/**
 * Writes that end a stretch of editing for everyone: a draft saved after one of them is a new
 * entry, so the log still shows what each publish or request saw.
 */
const BOUNDARIES = [
  /^\/v1\/publish$/,
  /^\/v1\/publish-requests(\/|$)/,
  /^\/v1\/versions\/[^/]+\/rollback$/,
];

/**
 * Records one audited write. A draft write (one with a `change`) folds into the entry of the
 * same caller's previous write when that was the same method on the same path, saved
 * within `COALESCE_WINDOW_MS`, with nobody else writing that field and no publish, publish
 * request or rollback since: the entry keeps its `before`, takes this write's `after`, and moves
 * to this write's time.
 */
export async function insertAuditEvent(tx: WorkspaceTx, row: AuditRow): Promise<void> {
  const now = new Date();
  if (row.change) {
    const previous = await previousEntry(tx, row, now);
    if (previous) {
      await tx
        .update(auditEvents)
        .set({ change: { before: previous.before, after: row.change.after }, createdAt: now })
        .where(eq(auditEvents.id, previous.id));
      return;
    }
  }
  await tx.insert(auditEvents).values({ ...row, createdAt: now });
}

async function previousEntry(
  tx: WorkspaceTx,
  row: AuditRow,
  now: Date,
): Promise<{ id: string; before: string | null } | undefined> {
  const [last] = await tx
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.workspaceId, row.workspaceId),
        row.memberId ? eq(auditEvents.memberId, row.memberId) : isNull(auditEvents.memberId),
        row.keyId ? eq(auditEvents.keyId, row.keyId) : isNull(auditEvents.keyId),
      ),
    )
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(1);
  if (
    !last?.change ||
    last.method !== row.method ||
    last.path !== row.path ||
    now.getTime() - last.createdAt.getTime() > COALESCE_WINDOW_MS
  ) {
    return undefined;
  }
  // Anyone's write to the same field, or a publish, since then ends the stretch.
  const [since] = await tx
    .select({ path: auditEvents.path })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.workspaceId, row.workspaceId),
        gte(auditEvents.createdAt, last.createdAt),
        ne(auditEvents.id, last.id),
        or(
          eq(auditEvents.path, row.path),
          ...BOUNDARIES.map((pattern) => sql`${auditEvents.path} ~ ${pattern.source}`),
        ),
      ),
    )
    .limit(1);
  if (since) return undefined;
  return { id: last.id, before: last.change.before };
}
