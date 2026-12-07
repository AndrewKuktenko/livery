/**
 * Deleting an email (docs/adr/0064): its Template and every draft of it go in
 * one transaction. The published bundle keeps it until the next publish, which leaves it out
 * (publish-scope.ts). The Sent log, test sends and alerts keep their rows: they're history.
 */
import { and, eq } from "drizzle-orm";
import type { WorkspaceTx } from "./db/client.ts";
import { bodyDesigns, slotOverrides, templates } from "./db/schema.ts";

/** Removes the Template `key` and its Slots and Body design. */
export async function deleteTemplateDrafts(
  tx: WorkspaceTx,
  workspaceId: string,
  key: string,
): Promise<void> {
  for (const table of [slotOverrides, bodyDesigns]) {
    await tx
      .delete(table)
      .where(and(eq(table.workspaceId, workspaceId), eq(table.templateKey, key)));
  }
  await tx
    .delete(templates)
    .where(and(eq(templates.workspaceId, workspaceId), eq(templates.key, key)));
}
