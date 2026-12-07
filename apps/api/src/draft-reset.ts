/**
 * Sets drafts back to earlier values: a rollback that also resets the drafts (ADR 0005), and a
 * rejected publish request that discards its changes (ADR 0022). Both name draft paths (the
 * `Source` keys of versions.ts) and the values to put back; an absent value removes the draft.
 */
import { and, eq } from "drizzle-orm";
import { DESIGN_ROW_KEY } from "./body-designs.ts";
import type { WorkspaceTx } from "./db/client.ts";
import {
  bodyDesigns,
  layouts,
  sharedSlotOverrides,
  slotOverrides,
  themeOverrides,
} from "./db/schema.ts";
import { SHARED_SLOT_ROW_KEY } from "./shared-slots.ts";
import type { Source } from "./versions.ts";

type DraftPath =
  | { kind: "layout" }
  | { kind: "theme"; field: string }
  | { kind: "slot"; key: string; slot: string; locale: string }
  | { kind: "shared"; slot: string; locale: string }
  | { kind: "design"; key: string };

/**
 * What a draft path names, if a reset can write it: the Layout, a Theme field, Slot, Shared Slot
 * or Body design. Template definitions aren't drafts an operator writes in the editor, so a reset
 * leaves them as they are.
 */
export function parseDraftPath(path: string): DraftPath | undefined {
  const parts = path.split("/");
  if (parts.length === 1 && parts[0] === "layout") return { kind: "layout" };
  if (parts.length === 4 && parts[0] === "layout" && parts[1] === "slots") {
    return { kind: "shared", slot: parts[2]!, locale: parts[3]! };
  }
  if (parts.length === 2 && parts[0] === "theme") return { kind: "theme", field: parts[1]! };
  if (parts.length === 5 && parts[0] === "templates" && parts[2] === "slots") {
    const [, key, , slot, locale] = parts as [string, string, string, string, string];
    return { kind: "slot", key, slot, locale };
  }
  if (parts.length === 3 && parts[0] === "templates" && parts[2] === "body-design") {
    return { kind: "design", key: parts[1]! };
  }
  return undefined;
}

/**
 * Writes each of `paths` to its value in `target` (absent: no draft). Paths a reset can't write
 * are returned as `skipped`.
 */
export async function resetDrafts(
  tx: WorkspaceTx,
  workspaceId: string,
  target: Source,
  paths: Iterable<string>,
): Promise<{ reset: string[]; skipped: string[] }> {
  const reset: string[] = [];
  const skipped: string[] = [];
  for (const path of new Set(paths)) {
    const draft = parseDraftPath(path);
    if (!draft) {
      skipped.push(path);
      continue;
    }
    const value = Object.hasOwn(target, path) ? target[path] : undefined;
    if (draft.kind === "layout") {
      if (value === undefined) skipped.push(path);
      else {
        await tx.update(layouts).set({ mjml: value }).where(eq(layouts.workspaceId, workspaceId));
        reset.push(path);
      }
      continue;
    }
    if (draft.kind === "theme") await resetThemeField(tx, workspaceId, draft, value);
    else if (draft.kind === "slot") await resetSlot(tx, workspaceId, draft, value);
    else if (draft.kind === "shared") await resetSharedSlot(tx, workspaceId, draft, value);
    else await resetDesign(tx, workspaceId, draft, value);
    reset.push(path);
  }
  return { reset, skipped };
}

async function resetThemeField(
  tx: WorkspaceTx,
  workspaceId: string,
  { field }: Extract<DraftPath, { kind: "theme" }>,
  value: string | undefined,
): Promise<void> {
  if (value === undefined) {
    await tx
      .delete(themeOverrides)
      .where(and(eq(themeOverrides.workspaceId, workspaceId), eq(themeOverrides.field, field)));
    return;
  }
  await tx
    .insert(themeOverrides)
    .values({ workspaceId, field, value })
    .onConflictDoUpdate({
      target: [themeOverrides.workspaceId, themeOverrides.field],
      set: { value },
    });
}

async function resetSlot(
  tx: WorkspaceTx,
  workspaceId: string,
  { key, slot, locale }: Extract<DraftPath, { kind: "slot" }>,
  value: string | undefined,
): Promise<void> {
  if (value === undefined) {
    await tx
      .delete(slotOverrides)
      .where(
        and(
          eq(slotOverrides.workspaceId, workspaceId),
          eq(slotOverrides.templateKey, key),
          eq(slotOverrides.slot, slot),
          eq(slotOverrides.locale, locale),
        ),
      );
    return;
  }
  await tx
    .insert(slotOverrides)
    .values({ workspaceId, templateKey: key, slot, locale, value })
    .onConflictDoUpdate({
      target: [
        slotOverrides.workspaceId,
        slotOverrides.templateKey,
        slotOverrides.slot,
        slotOverrides.locale,
      ],
      set: { value },
    });
}

async function resetSharedSlot(
  tx: WorkspaceTx,
  workspaceId: string,
  { slot, locale }: Extract<DraftPath, { kind: "shared" }>,
  value: string | undefined,
): Promise<void> {
  if (value === undefined) {
    await tx
      .delete(sharedSlotOverrides)
      .where(
        and(
          eq(sharedSlotOverrides.workspaceId, workspaceId),
          eq(sharedSlotOverrides.slot, slot),
          eq(sharedSlotOverrides.locale, locale),
        ),
      );
    return;
  }
  await tx
    .insert(sharedSlotOverrides)
    .values({ workspaceId, slot, locale, value })
    .onConflictDoUpdate({ target: SHARED_SLOT_ROW_KEY, set: { value } });
}

async function resetDesign(
  tx: WorkspaceTx,
  workspaceId: string,
  { key }: Extract<DraftPath, { kind: "design" }>,
  value: string | undefined,
): Promise<void> {
  if (value === undefined) {
    await tx
      .delete(bodyDesigns)
      .where(and(eq(bodyDesigns.workspaceId, workspaceId), eq(bodyDesigns.templateKey, key)));
    return;
  }
  await tx
    .insert(bodyDesigns)
    .values({ workspaceId, templateKey: key, design: value })
    .onConflictDoUpdate({ target: DESIGN_ROW_KEY, set: { design: value } });
}
