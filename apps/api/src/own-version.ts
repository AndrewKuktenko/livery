import { and, eq, isNotNull } from "drizzle-orm";
import type { WorkspaceTx } from "./db/client.ts";
import { templates } from "./db/schema.ts";

/**
 * Locks the Template's row for this transaction. A draft write calls it (or `markOwnVersion`,
 * whose update locks it too) before it writes any draft, so it and a common Template's delivery,
 * which locks the row first as well, take turns rather than wait on each other's drafts.
 */
export async function lockTemplate(
  tx: WorkspaceTx,
  workspaceId: string,
  key: string,
): Promise<void> {
  await tx
    .select({ key: templates.key })
    .from(templates)
    .where(and(eq(templates.workspaceId, workspaceId), eq(templates.key, key)))
    .for("update");
}

/**
 * The first change made to a common Template's copy in its Workspace makes it the Workspace's
 * own version (docs/adr/0060): a draft write that changes its text or design at the Workspace,
 * or its personal details. Called by those writes, in their transaction, before they write the
 * draft. A Template that isn't a `common` copy is left as it is. The fan-out and "Use theirs"
 * write a copy's drafts without it.
 */
export async function markOwnVersion(
  tx: WorkspaceTx,
  workspaceId: string,
  key: string,
): Promise<void> {
  await tx
    .update(templates)
    .set({ commonMode: "own" })
    .where(
      and(
        eq(templates.workspaceId, workspaceId),
        eq(templates.key, key),
        isNotNull(templates.commonTemplateId),
        eq(templates.commonMode, "common"),
      ),
    );
}
