/**
 * Who saved each draft path last, read back from the audit log (docs/adr/0025): the editor's
 * review before a publish, and a publish request's "from this agent" (ADR 0022), both say whose
 * change each one is, since drafts are shared by everyone in the Workspace.
 */
import type { DraftWriter } from "@livery/contract";
import { and, desc, eq, lt } from "drizzle-orm";
import type { WorkspaceTx } from "./db/client.ts";
import { auditEvents } from "./db/schema.ts";

/** How far back the log is read. Far more than a stretch of drafting between two publishes. */
const SCAN_LIMIT = 5000;

type Row = Pick<
  typeof auditEvents.$inferSelect,
  "memberId" | "keyId" | "method" | "path" | "body" | "createdAt"
>;

/**
 * The last recorded writer of each of `paths` (draft paths, as `readSource` keys them), up to
 * `before` when given. A path with no recorded write, or last set by a rollback or rejection
 * that reset the drafts, has none.
 */
export async function lastWriters(
  tx: WorkspaceTx,
  workspaceId: string,
  paths: Iterable<string>,
  before?: Date,
): Promise<Record<string, DraftWriter>> {
  const wanted = new Set(paths);
  const writers: Record<string, DraftWriter> = {};
  if (wanted.size === 0) return writers;
  const rows: Row[] = await tx
    .select({
      memberId: auditEvents.memberId,
      keyId: auditEvents.keyId,
      method: auditEvents.method,
      path: auditEvents.path,
      body: auditEvents.body,
      createdAt: auditEvents.createdAt,
    })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.workspaceId, workspaceId),
        before ? lt(auditEvents.createdAt, before) : undefined,
      ),
    )
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(SCAN_LIMIT);
  // Templates whose drafts a later "Discard changes" set back: older writes to them don't count.
  const discarded: string[] = [];
  for (const row of rows) {
    // Older writes than a reset of the drafts no longer explain what's in them.
    if (resetsDrafts(row)) break;
    const template = discardedTemplate(row);
    if (template !== undefined) {
      discarded.push(`templates/${template}/`);
      continue;
    }
    const path = draftPathOf(row);
    if (path === undefined || !wanted.has(path) || writers[path]) continue;
    if (discarded.some((prefix) => path.startsWith(prefix))) continue;
    writers[path] = {
      memberId: row.memberId,
      keyId: row.keyId,
      at: row.createdAt.toISOString(),
    };
    if (Object.keys(writers).length === wanted.size) break;
  }
  return writers;
}

/** Whether a write is the requester's own: the same CLI key, or the same member signed in. */
export function writtenBy(
  writer: DraftWriter | undefined,
  requester: { memberId: string; keyId: string | null },
): boolean {
  if (!writer) return false;
  if (requester.keyId !== null) return writer.keyId === requester.keyId;
  return writer.keyId === null && writer.memberId === requester.memberId;
}

/** The Template a "Discard changes" set back (POST /v1/templates/{key}/discard), if it's one. */
function discardedTemplate(row: Row): string | undefined {
  if (row.method !== "POST") return undefined;
  return /^\/v1\/templates\/([^/]+)\/discard$/.exec(row.path)?.[1];
}

function resetsDrafts(row: Row): boolean {
  if (row.method !== "POST" || !row.body) return false;
  if (/^\/v1\/versions\/[^/]+\/rollback$/.test(row.path)) return row.body.resetDrafts === true;
  if (/^\/v1\/publish-requests\/[^/]+\/reject$/.test(row.path)) {
    return row.body.discardChanges === true;
  }
  return false;
}

/** The draft path an audited write changed, if it changed exactly one. */
function draftPathOf(row: Row): string | undefined {
  const parts = row.path
    .replace(/^\/v1\//, "")
    .split("/")
    .map((part) => decodeURIComponent(part));
  const [kind] = parts;
  if (row.method !== "PUT" && row.method !== "DELETE") return undefined;
  if (kind === "layout" && parts.length === 1) return "layout";
  if (kind === "templates" && parts.length === 2) return parts.join("/");
  if (kind === "sections" && parts.length === 2) return parts.join("/");
  const draft =
    (kind === "theme" && parts.length === 2) ||
    (kind === "templates" && parts[2] === "slots" && parts.length === 5) ||
    (kind === "layout" && parts[1] === "slots" && parts.length === 4) ||
    (kind === "templates" && parts[2] === "body-design" && parts.length === 3);
  return draft ? parts.join("/") : undefined;
}
