/**
 * Closing the Publish requests a publish made moot (spec #50, the final review; docs/adr/0053):
 * `publishCompiled` calls this once the new Version is recorded, so a Manager's own publish and
 * a common Template's delivery close them, as an approval does. Go
 * back and Use theirs call `closeMootRequestsNow` once they've reset the drafts.
 *
 * - A pending request whose parts (its email's, or every draft) are now live as it asked is
 *   `approved` as the new Version: what it asked for went live. The routes then tell whoever
 *   asked (`NotificationEvents.requestsLive`).
 * - One whose parts' drafts are now what's live, but aren't what it asked for, is `superseded`:
 *   its changes are gone from the drafts (Go back, Use theirs) or newer ones went live over them,
 *   so there's nothing left of it to approve.
 */
import { and, eq } from "drizzle-orm";
import { withWorkspace, type Database, type WorkspaceTx } from "./db/client.ts";
import { publishRequests } from "./db/schema.ts";
import { selectedPaths } from "./publish-scope.ts";
import { lockPublishing, readSource, readVersion, sameSources, type Source } from "./versions.ts";

/**
 * `closeMootRequests` for the newest Version, in a transaction of its own: for what changes the
 * drafts after its publish (Go back with `resetDrafts`), or publishes outside `publishCompiled`
 * (a whole-Workspace rollback).
 */
export async function closeMootRequestsNow(
  db: Database,
  workspaceId: string,
  decidedByMemberId: string | null,
): Promise<void> {
  await withWorkspace(db, workspaceId, async (tx) => {
    await lockPublishing(tx, workspaceId);
    const latest = await readVersion(tx, workspaceId);
    if (!latest) return;
    const live = { version: latest.number, source: latest.source };
    await closeMootRequests(tx, workspaceId, live, decidedByMemberId);
  });
}

export async function closeMootRequests(
  tx: WorkspaceTx,
  workspaceId: string,
  live: { version: number; source: Source },
  decidedByMemberId: string | null,
): Promise<void> {
  const pending = await tx
    .select({
      id: publishRequests.id,
      selection: publishRequests.selection,
      source: publishRequests.source,
    })
    .from(publishRequests)
    .where(
      and(eq(publishRequests.workspaceId, workspaceId), eq(publishRequests.status, "pending")),
    );
  if (pending.length === 0) return;
  const drafts = await readSource(tx, workspaceId);
  const decidedAt = new Date();
  for (const request of pending) {
    const only = request.selection;
    const ours = (source: Source) => (only ? selectedPaths(source, only) : source);
    const asked = ours(request.source);
    const status = sameSources(asked, ours(live.source))
      ? ("approved" as const)
      : sameSources(ours(drafts), ours(live.source))
        ? ("superseded" as const)
        : undefined;
    if (!status) continue;
    await tx
      .update(publishRequests)
      .set(
        status === "approved"
          ? { status, version: live.version, decidedByMemberId, decidedAt }
          : { status, decidedAt },
      )
      .where(and(eq(publishRequests.id, request.id), eq(publishRequests.status, "pending")));
  }
}
