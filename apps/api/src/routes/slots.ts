import { htmlProblems, resolveSlotsWithLocale, slotLocales } from "@livery/compile";
import {
  clearSlot,
  elementOfSlot,
  elementSlotProp,
  type ErrorBody,
  getSlots,
  setSlot,
  type ResolvedSlots,
  type SlotWarning,
  textWarning,
} from "@livery/contract";
import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { recordChange } from "../audit.ts";
import { errorBody, type App, type AppDeps, type AppEnv } from "../context.ts";
import { withWorkspace, type WorkspaceTx } from "../db/client.ts";
import { slotOverrides, templates } from "../db/schema.ts";
import { lockedElementsIn, lockedSlotRefusal } from "../locked-elements.ts";
import { lockTemplate, markOwnVersion } from "../own-version.ts";
import { slotsByTemplate } from "../publish.ts";

/**
 * Why `value` can't be written to `slot`, or undefined: an `html` Element's HTML is sent as
 * written, so it may run nothing (ADR 0049). Publish checks it again for values stored before.
 */
export function htmlSlotRefusal(slot: string, value: string): ErrorBody | undefined {
  if (elementSlotProp(slot) !== "html") return undefined;
  const [problem, ...more] = htmlProblems(value);
  if (problem === undefined) return undefined;
  const element = elementOfSlot(slot);
  return errorBody(
    "html_not_allowed",
    `Element "${element}"'s HTML can't be saved: ${[problem, ...more].join("; ")}`,
  );
}

/**
 * What a caller is told of a value it stored (docs/adr/0098): a Text's content the editor can't
 * show whole (`textWarning`, the rule the editor opens a Text by). Stored all the same.
 */
export function slotWarnings(slot: string, value: string): SlotWarning[] | undefined {
  if (elementSlotProp(slot) !== "text") return undefined;
  const message = textWarning(value);
  return message ? [{ code: "text_not_editable", message }] : undefined;
}

/** One Slot × locale of one Template. */
export interface SlotRef {
  key: string;
  slot: string;
  locale: string;
}

export function registerSlotRoutes(app: App, { db }: AppDeps): void {
  app.openapi(setSlot, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { key, slot, locale } = c.req.valid("param");
    const { value } = c.req.valid("json");
    const notHtml = htmlSlotRefusal(slot, value);
    if (notHtml) return c.json(notHtml, 400);

    const refused = await withWorkspace(db, workspaceId, async (tx) => {
      const missing = await missingTemplate(tx, workspaceId, key);
      if (missing) return errorBody("not_found", missing);
      const lockedElement = lockedSlotRefusal(await lockedElementsIn(tx, workspaceId, key), slot);
      if (lockedElement) return errorBody("locked", lockedElement);
      await storeSlot(c, tx, workspaceId, { key, slot, locale }, value);
      return undefined;
    });

    if (refused?.error.code === "not_found") return c.json(refused, 404);
    if (refused) return c.json(refused, 409);
    const warnings = slotWarnings(slot, value);
    return c.json(
      {
        template: key,
        slot,
        locale,
        value,
        state: "draft" as const,
        ...(warnings && { warnings }),
      },
      200,
    );
  });

  app.openapi(clearSlot, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { key, slot, locale } = c.req.valid("param");
    const refused = await withWorkspace(db, workspaceId, async (tx) => {
      const missing = await missingTemplate(tx, workspaceId, key);
      if (missing) return errorBody("not_found", missing);
      const lockedElement = lockedSlotRefusal(await lockedElementsIn(tx, workspaceId, key), slot);
      if (lockedElement) return errorBody("locked", lockedElement);
      await removeSlot(c, tx, workspaceId, { key, slot, locale });
      return undefined;
    });
    if (refused?.error.code === "not_found") return c.json(refused, 404);
    if (refused) return c.json(refused, 409);
    return c.body(null, 204);
  });

  app.openapi(getSlots, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { key } = c.req.valid("param");
    const result = await withWorkspace(db, workspaceId, async (tx) => {
      const missing = await missingTemplate(tx, workspaceId, key);
      if (missing) return missing;
      return { locales: (await readSlots(tx, workspaceId, key)).locales };
    });
    if (typeof result === "string") return c.json(errorBody("not_found", result), 404);
    return c.json(result, 200);
  });
}

/**
 * A Template's Slots as resolved per locale (drafts included), and the Workspace's own values.
 * Every locale the Workspace has a value in is listed, with en-US and `alsoLocales`.
 */
export async function readSlots(
  tx: WorkspaceTx,
  workspaceId: string,
  key: string,
  alsoLocales: readonly string[] = [],
): Promise<{ locales: ResolvedSlots["locales"]; own: Record<string, Record<string, string>> }> {
  const rows = await tx
    .select({
      templateKey: slotOverrides.templateKey,
      slot: slotOverrides.slot,
      locale: slotOverrides.locale,
      value: slotOverrides.value,
    })
    .from(slotOverrides)
    .where(and(eq(slotOverrides.workspaceId, workspaceId), eq(slotOverrides.templateKey, key)));
  const slots = slotsByTemplate(rows)[key] ?? {};
  const locales: ResolvedSlots["locales"] = {};
  for (const locale of new Set([...slotLocales(slots), ...alsoLocales])) {
    const resolved = resolveSlotsWithLocale(slots, locale);
    locales[locale] = Object.fromEntries(
      Object.entries(resolved).map(([slot, { value, locale: from }]) => [
        slot,
        { value, source: "workspace" as const, locale: from },
      ]),
    );
  }
  const own: Record<string, Record<string, string>> = {};
  for (const row of rows) (own[row.locale] ??= {})[row.slot] = row.value;
  return { locales, own };
}

/** Stores `value` as the Workspace's value of a Slot × locale, recording the change. */
export async function storeSlot(
  c: Context<AppEnv>,
  tx: WorkspaceTx,
  workspaceId: string,
  ref: SlotRef,
  value: string,
): Promise<void> {
  const { key, slot, locale } = ref;
  await lockTemplate(tx, workspaceId, key);
  const [previous] = await tx
    .select({ value: slotOverrides.value })
    .from(slotOverrides)
    .where(atSlot(workspaceId, ref));
  recordChange(c, previous?.value, value);
  if (previous?.value !== value) await markOwnVersion(tx, workspaceId, key);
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

/** Removes the Workspace's value of a Slot × locale, recording the change. */
export async function removeSlot(
  c: Context<AppEnv>,
  tx: WorkspaceTx,
  workspaceId: string,
  ref: SlotRef,
): Promise<void> {
  await lockTemplate(tx, workspaceId, ref.key);
  const [removed] = await tx
    .delete(slotOverrides)
    .where(atSlot(workspaceId, ref))
    .returning({ value: slotOverrides.value });
  recordChange(c, removed?.value, null);
  if (removed) await markOwnVersion(tx, workspaceId, ref.key);
}

/** Matches exactly one Slot × locale's row. */
function atSlot(workspaceId: string, { key, slot, locale }: SlotRef) {
  return and(
    eq(slotOverrides.workspaceId, workspaceId),
    eq(slotOverrides.templateKey, key),
    eq(slotOverrides.slot, slot),
    eq(slotOverrides.locale, locale),
  );
}

/** Why the Template can't be found ("No Template ..."), or undefined when it exists. */
export async function missingTemplate(
  tx: WorkspaceTx,
  workspaceId: string,
  key: string,
): Promise<string | undefined> {
  const [template] = await tx
    .select({ key: templates.key })
    .from(templates)
    .where(and(eq(templates.workspaceId, workspaceId), eq(templates.key, key)));
  return template ? undefined : `No Template "${key}"`;
}
