/**
 * Body designs (spec #27): one draft design per Template, the Workspace's own. An Element's text
 * lives in its Element Slots (`{elementId}.{prop}`), rows of `slot_overrides`, so they resolve
 * like any Slot.
 */
import {
  canonicalJson,
  elementOfSlot,
  elementSlots,
  type BodyDesign,
  type ErrorBody,
} from "@livery/contract";
import { and, eq, inArray } from "drizzle-orm";
import type { Context } from "hono";
import { recordChange, recordImpliedWrites } from "./audit.ts";
import { errorBody, type AppEnv } from "./context.ts";
import type { WorkspaceTx } from "./db/client.ts";
import { bodyDesigns, slotOverrides } from "./db/schema.ts";
import { lockTemplate, markOwnVersion } from "./own-version.ts";

/** A design as stored (the validated JSON a write kept). */
export function parseDesign(stored: string): BodyDesign {
  return JSON.parse(stored) as BodyDesign;
}

/** One Template's design draft, if it has one. */
export async function readDesign(
  tx: WorkspaceTx,
  workspaceId: string,
  key: string,
): Promise<BodyDesign | undefined> {
  const [row] = await tx
    .select({ design: bodyDesigns.design })
    .from(bodyDesigns)
    .where(atDesign(workspaceId, key));
  return row && parseDesign(row.design);
}

/**
 * The 409 for a write whose `replaces` (the design its writer last saw, null for none) isn't the
 * Template's design any more: someone changed it since. Undefined to go ahead, also when the
 * writer didn't say what it replaces.
 */
export function designConflict(
  current: BodyDesign | undefined,
  replaces: BodyDesign | null | undefined,
): { status: 409; body: ErrorBody } | undefined {
  if (replaces === undefined) return undefined;
  const stored = current ? canonicalJson(current) : null;
  if (stored === (replaces === null ? null : canonicalJson(replaces))) return undefined;
  return {
    status: 409,
    body: errorBody(
      "conflict",
      "This email's design changed since it was read (another tab or person saved it). Reload to see it, then make the change again.",
    ),
  };
}

/** What `storeDesign` stores: `design` as the Template's, over `previous`. */
export interface DesignWrite {
  workspaceId: string;
  key: string;
  /** The design stored before this write, if any. */
  previous: BodyDesign | undefined;
  design: BodyDesign;
}

/**
 * Stores the Template's design, records the change in the audit log, and removes the Element
 * Slots the design doesn't use now. The caller checked the plan and Locked Elements. Returns the
 * removed Element Slots as draft paths (`templates/{key}/slots/...`).
 */
export async function storeDesign(
  c: Context<AppEnv>,
  tx: WorkspaceTx,
  write: DesignWrite,
): Promise<string[]> {
  const { workspaceId, key, previous, design } = write;
  await lockTemplate(tx, workspaceId, key);
  const value = JSON.stringify(design);
  const before = previous === undefined ? null : JSON.stringify(previous);
  recordChange(c, before, value);
  if (before !== value) await markOwnVersion(tx, workspaceId, key);
  await tx
    .insert(bodyDesigns)
    .values({ workspaceId, templateKey: key, design: value })
    .onConflictDoUpdate({ target: DESIGN_ROW_KEY, set: { design: value } });
  const removed = await removeElementSlots(c, tx, workspaceId, key);
  return removed.map(({ slot, locale }) => `templates/${key}/slots/${slot}/${locale}`);
}

/** The columns a design row is unique by: one per Workspace and Template. */
export const DESIGN_ROW_KEY = [bodyDesigns.workspaceId, bodyDesigns.templateKey];

/** Removes the Template's design, recording it, and the Element Slots it used. */
export async function removeDesign(
  c: Context<AppEnv>,
  tx: WorkspaceTx,
  target: { workspaceId: string; key: string },
): Promise<void> {
  await lockTemplate(tx, target.workspaceId, target.key);
  const [removed] = await tx
    .delete(bodyDesigns)
    .where(atDesign(target.workspaceId, target.key))
    .returning({ design: bodyDesigns.design });
  recordChange(c, removed?.design ?? null, null);
  if (removed) await markOwnVersion(tx, target.workspaceId, target.key);
  await removeElementSlots(c, tx, target.workspaceId, target.key);
}

/** Matches the design row of one Template. */
export function atDesign(workspaceId: string, key: string) {
  return and(eq(bodyDesigns.workspaceId, workspaceId), eq(bodyDesigns.templateKey, key));
}

/** Removes the Element Slots no design uses now, and records each removal in the audit log. */
async function removeElementSlots(
  c: Context<AppEnv>,
  tx: WorkspaceTx,
  workspaceId: string,
  key: string,
): Promise<RemovedElementSlot[]> {
  const removed = await removeUnusedElementSlots(tx, workspaceId, key);
  recordImpliedWrites(
    c,
    removed.map(({ slot, locale, value }) => ({
      method: "DELETE" as const,
      path: `/v1/templates/${key}/slots/${slot}/${locale}`,
      change: { before: value, after: null },
    })),
  );
  return removed;
}

/** An Element Slot value a design write removed. */
export interface RemovedElementSlot {
  slot: string;
  locale: string;
  value: string;
}

/**
 * Removes the Template's Element Slot values whose Element its design doesn't hold any more, or
 * holds as a type without that Slot (all of them when it has no design). Call it after writing or clearing a design. Drafts only:
 * published Versions keep theirs.
 */
export async function removeUnusedElementSlots(
  tx: WorkspaceTx,
  workspaceId: string,
  key: string,
): Promise<RemovedElementSlot[]> {
  const slotRows = (
    await tx
      .select({
        id: slotOverrides.id,
        slot: slotOverrides.slot,
        locale: slotOverrides.locale,
        value: slotOverrides.value,
      })
      .from(slotOverrides)
      .where(and(eq(slotOverrides.workspaceId, workspaceId), eq(slotOverrides.templateKey, key)))
  ).filter((row) => elementOfSlot(row.slot) !== undefined);
  if (slotRows.length === 0) return [];

  const design = await readDesign(tx, workspaceId, key);
  // An Element whose type changed keeps only its new type's Slot: a text's `el_x.text` goes
  // when el_x is a button now.
  const used = new Set(design ? elementSlots(design) : []);
  const unused = slotRows.filter((row) => !used.has(row.slot));
  if (unused.length > 0) {
    await tx.delete(slotOverrides).where(
      inArray(
        slotOverrides.id,
        unused.map((row) => row.id),
      ),
    );
  }
  return unused.map(({ slot, locale, value }) => ({ slot, locale, value }));
}
