import type { SlotUsingVariables } from "@livery/contract";
import { formatVariablePath as formatPath, schemaDeclares as declares } from "@livery/compile";
import { slotVariables } from "@livery/render";
import { and, eq } from "drizzle-orm";
import type { WorkspaceTx } from "./db/client.ts";
import { sharedSlotOverrides, slotOverrides, templates } from "./db/schema.ts";
import { readVersion } from "./versions.ts";

type JsonSchema = Record<string, unknown>;

/**
 * The Slots that read a variable the new schema removes or renames: one the stored schema
 * declares and the new one doesn't. Both the drafts and the published Version count, because the
 * live email keeps reading its variables until the next publish. So do the Shared Slots the
 * Template reads (those it has no Slot of its own for, docs/adr/0044). A new Template has none.
 */
export async function slotsUsingRemovedVariables(
  tx: WorkspaceTx,
  workspaceId: string,
  key: string,
  schema: JsonSchema,
): Promise<SlotUsingVariables[]> {
  const [stored] = await tx
    .select({ schema: templates.schema })
    .from(templates)
    .where(and(eq(templates.workspaceId, workspaceId), eq(templates.key, key)));
  if (!stored) return [];

  const used = new Map<string, Set<string>>();
  for (const { slot, locale, source, shared } of await slotSources(tx, workspaceId, key)) {
    for (const path of slotVariables(source)) {
      if (declares(stored.schema, path) && !declares(schema, path)) {
        const id = `${shared ? "shared" : ""}\u0000${slot}\u0000${locale}`;
        if (!used.has(id)) used.set(id, new Set());
        used.get(id)?.add(formatPath(path));
      }
    }
  }
  return [...used]
    .map(([id, variables]) => {
      const [shared = "", slot = "", locale = ""] = id.split("\u0000");
      return {
        template: key,
        slot,
        locale,
        ...(shared && { shared: true as const }),
        variables: [...variables].toSorted(),
      };
    })
    .toSorted(
      (a, b) =>
        Number(a.shared ?? false) - Number(b.shared ?? false) ||
        a.slot.localeCompare(b.slot) ||
        a.locale.localeCompare(b.locale),
    );
}

export function describeSlotsUsingVariables(key: string, slots: SlotUsingVariables[]): string {
  const uses = slots
    .map(
      ({ slot, locale, shared, variables }) =>
        `${shared ? "Shared Slot" : "Slot"} "${slot}" (${locale}) uses ${variables.join(", ")}`,
    )
    .join("; ");
  return `This push removes or renames variables of ${key} that Slots still use: ${uses}. To rename a variable, add the new variable beside the old one and push, change those Slots to use it and publish, then remove the old variable and push again. To remove one, take it out of those Slots and publish first.`;
}

/**
 * Every Slot value of one Template, and every Shared Slot value it reads (`shared`): the drafts,
 * then the published Version's. A Shared Slot counts where the Template has no Slot of that name
 * of its own, in the drafts or in the published Version respectively.
 */
async function slotSources(
  tx: WorkspaceTx,
  workspaceId: string,
  key: string,
): Promise<{ slot: string; locale: string; source: string; shared?: boolean }[]> {
  const drafts = await tx
    .select({ slot: slotOverrides.slot, locale: slotOverrides.locale, source: slotOverrides.value })
    .from(slotOverrides)
    .where(and(eq(slotOverrides.workspaceId, workspaceId), eq(slotOverrides.templateKey, key)));
  const sharedDrafts = await tx
    .select({
      slot: sharedSlotOverrides.slot,
      locale: sharedSlotOverrides.locale,
      source: sharedSlotOverrides.value,
    })
    .from(sharedSlotOverrides)
    .where(eq(sharedSlotOverrides.workspaceId, workspaceId));

  const published = await readVersion(tx, workspaceId);
  const live = slotsAt(published?.source ?? {}, `templates/${key}/slots/`);
  const liveShared = slotsAt(published?.source ?? {}, "layout/slots/");
  /** The Shared Slot values a Template reads: those named like none of its own. */
  const read = (shared: typeof drafts, own: typeof drafts) => {
    const names = new Set(own.map(({ slot }) => slot));
    return shared.filter(({ slot }) => !names.has(slot)).map((row) => ({ ...row, shared: true }));
  };
  return [...drafts, ...live, ...read(sharedDrafts, drafts), ...read(liveShared, live)];
}

/** The `{slot}/{locale}` values under `prefix` in a Source. */
function slotsAt(
  source: Record<string, string>,
  prefix: string,
): { slot: string; locale: string; source: string }[] {
  return Object.entries(source).flatMap(([path, value]) => {
    const at = path.indexOf(prefix);
    if (at !== 0) return [];
    const [slot, locale, ...rest] = path.slice(prefix.length).split("/");
    return slot && locale && rest.length === 0 ? [{ slot, locale, source: value }] : [];
  });
}
