/**
 * Shared Slots (docs/adr/0044): the Layout's own Slots, stored once per locale, which compile
 * gives to every Template without a Slot of that name. What the routes, publish and resets share:
 * the rows and their resolution.
 */
import { resolveSlotsWithLocale, slotLocales } from "@livery/compile";
import type { ResolvedSharedSlots } from "@livery/contract";
import { and, eq } from "drizzle-orm";
import type { WorkspaceTx } from "./db/client.ts";
import { sharedSlotOverrides } from "./db/schema.ts";
import { record } from "./publish-scope.ts";

/** One Shared Slot × locale. */
export interface SharedSlotRef {
  slot: string;
  locale: string;
}

/** The unique key of a Shared Slot row, for upserts. */
export const SHARED_SLOT_ROW_KEY = [
  sharedSlotOverrides.workspaceId,
  sharedSlotOverrides.slot,
  sharedSlotOverrides.locale,
];

/** The Shared Slots as resolved per locale (drafts included): the resolution publish runs. */
export async function readSharedSlots(
  tx: WorkspaceTx,
  workspaceId: string,
): Promise<ResolvedSharedSlots["locales"]> {
  const rows = await tx
    .select({
      slot: sharedSlotOverrides.slot,
      locale: sharedSlotOverrides.locale,
      value: sharedSlotOverrides.value,
    })
    .from(sharedSlotOverrides)
    .where(eq(sharedSlotOverrides.workspaceId, workspaceId));
  const slots = sharedSlotsOf(rows);
  const locales: ResolvedSharedSlots["locales"] = {};
  for (const locale of slotLocales(slots)) {
    const resolved = resolveSlotsWithLocale(slots, locale);
    locales[locale] = Object.fromEntries(
      Object.entries(resolved).map(([slot, { value, locale: from }]) => [
        slot,
        { value, source: "workspace" as const, locale: from },
      ]),
    );
  }
  return locales;
}

/** Shared Slot rows → Slot name → locale → Liquid source. */
export function sharedSlotsOf(
  rows: readonly { slot: string; locale: string; value: string }[],
): Record<string, Record<string, string>> {
  const slots = record<Record<string, string>>();
  for (const { slot, locale, value } of rows) (slots[slot] ??= record())[locale] = value;
  return slots;
}

/** Matches exactly one Shared Slot × locale's row. */
export function atSharedSlot(workspaceId: string, { slot, locale }: SharedSlotRef) {
  return and(
    eq(sharedSlotOverrides.workspaceId, workspaceId),
    eq(sharedSlotOverrides.slot, slot),
    eq(sharedSlotOverrides.locale, locale),
  );
}
