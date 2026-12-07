/**
 * Starters (spec #50): the built-in ones (`@livery/compile`) and a Workspace's saved ones
 * (`starters` rows). "New email" copies one into a new Template's drafts; "Save
 * as template" copies an email's drafts into a row. Nothing links the two after.
 */
import { builtInStarter, BUILT_IN_STARTERS } from "@livery/compile";
import {
  DEFAULT_LOCALE,
  elementSlots,
  isUuid,
  type Starter,
  type StarterContent,
} from "@livery/contract";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Context } from "hono";
import { recordImpliedWrites } from "./audit.ts";
import type { AppEnv } from "./context.ts";
import type { WorkspaceTx } from "./db/client.ts";
import {
  accounts,
  accountStarters,
  bodyDesigns,
  slotOverrides,
  starters,
  templates,
} from "./db/schema.ts";
import { withSectionCopies } from "./section-drafts.ts";

/** A Starter with what an email made from it starts with. */
export type FoundStarter = Starter & { content: StarterContent };

/**
 * Every Starter the gallery shows: Blank and the built-in ones, then the Account's common
 * templates (docs/adr/0060), then the Workspace's saved ones, each newest first. The Workspace's
 * transaction sees its own Account's.
 */
export async function listStarters(tx: WorkspaceTx, workspaceId: string): Promise<Starter[]> {
  const saved = await tx
    .select({ id: starters.id, name: starters.name })
    .from(starters)
    .where(eq(starters.workspaceId, workspaceId))
    .orderBy(desc(starters.createdAt), starters.id);
  const fromAccount = await tx
    .select({ id: accountStarters.id, name: accountStarters.name, account: accounts.name })
    .from(accountStarters)
    .innerJoin(accounts, eq(accounts.id, accountStarters.accountId))
    .orderBy(desc(accountStarters.createdAt), accountStarters.id);
  return [
    ...BUILT_IN_STARTERS.map(({ id, name, description }) => ({
      id,
      name,
      description,
      saved: false,
    })),
    ...fromAccount.map(({ id, name, account }) => ({
      id,
      name,
      description: "",
      saved: true,
      account,
    })),
    ...saved.map(({ id, name }) => ({ id, name, description: "", saved: true })),
  ];
}

/** The Starter with this ID: a built-in one, or one this Workspace saved. */
export async function findStarter(
  tx: WorkspaceTx,
  workspaceId: string,
  id: string,
): Promise<FoundStarter | undefined> {
  const builtIn = builtInStarter(id);
  if (builtIn) {
    const { name, description, subject, preheader, design, texts, schema, sample } = builtIn;
    return {
      id,
      name,
      description,
      saved: false,
      content: { subject, preheader, design, texts, schema, sample },
    };
  }
  if (!isUuid(id)) return undefined;
  const [row] = await tx
    .select({ name: starters.name, content: starters.content })
    .from(starters)
    .where(and(eq(starters.workspaceId, workspaceId), eq(starters.id, id)));
  if (row) return { id, name: row.name, description: "", saved: true, content: row.content };
  // One of the Account's common templates: the Workspace's transaction sees only its own.
  const [common] = await tx
    .select({
      name: accountStarters.name,
      content: accountStarters.content,
      account: accounts.name,
    })
    .from(accountStarters)
    .innerJoin(accounts, eq(accounts.id, accountStarters.accountId))
    .where(eq(accountStarters.id, id));
  return (
    common && {
      id,
      name: common.name,
      description: "",
      saved: true,
      account: common.account,
      content: common.content,
    }
  );
}

/**
 * Writes a Starter's design and its en-US text (subject, preview text, each Element Slot) as a
 * new Template's drafts, each recorded in the audit log as its own write.
 */
export async function applyStarter(
  c: Context<AppEnv>,
  tx: WorkspaceTx,
  workspaceId: string,
  key: string,
  content: StarterContent,
): Promise<void> {
  const design = JSON.stringify(content.design);
  await tx.insert(bodyDesigns).values({ workspaceId, templateKey: key, design });
  const all: [string, string][] = [
    ["subject", content.subject],
    ["preheader", content.preheader],
    ...elementSlots(content.design).map((slot): [string, string] => [
      slot,
      content.texts[slot] ?? "",
    ]),
  ];
  const texts = all.filter(([, value]) => value !== "");
  if (texts.length > 0) {
    await tx.insert(slotOverrides).values(
      texts.map(([slot, value]) => ({
        workspaceId,
        templateKey: key,
        slot,
        locale: DEFAULT_LOCALE,
        value,
      })),
    );
  }
  recordImpliedWrites(c, [
    {
      method: "PUT",
      path: `/v1/templates/${key}/body-design`,
      change: { before: null, after: design },
    },
    ...texts.map(([slot, value]) => ({
      method: "PUT" as const,
      path: `/v1/templates/${key}/slots/${slot}/${DEFAULT_LOCALE}`,
      change: { before: null, after: value },
    })),
  ]);
}

/**
 * What "Save as template" keeps of an email: its design, its en-US subject, preview text and
 * Element text, and its schema and sample. `template` when there's no such Template, `design`
 * when it has no design.
 */
export async function starterContentOf(
  tx: WorkspaceTx,
  workspaceId: string,
  key: string,
): Promise<StarterContent | "template" | "design"> {
  const [template] = await tx
    .select({ schema: templates.schema, sample: templates.sample })
    .from(templates)
    .where(and(eq(templates.workspaceId, workspaceId), eq(templates.key, key)));
  if (!template) return "template";
  const [row] = await tx
    .select({ design: bodyDesigns.design })
    .from(bodyDesigns)
    .where(and(eq(bodyDesigns.workspaceId, workspaceId), eq(bodyDesigns.templateKey, key)));
  if (!row) return "design";
  // A synced section is this Workspace's: the Starter holds a copy of it (docs/adr/0066).
  const placed = await withSectionCopies(
    tx,
    workspaceId,
    JSON.parse(row.design) as StarterContent["design"],
  );
  const design = placed.design;
  const wanted = ["subject", "preheader", ...elementSlots(design)];
  const rows = await tx
    .select({ slot: slotOverrides.slot, value: slotOverrides.value })
    .from(slotOverrides)
    .where(
      and(
        eq(slotOverrides.workspaceId, workspaceId),
        eq(slotOverrides.templateKey, key),
        eq(slotOverrides.locale, DEFAULT_LOCALE),
        inArray(slotOverrides.slot, wanted),
      ),
    );
  const values = new Map(rows.map(({ slot, value }) => [slot, value]));
  const texts = Object.fromEntries(
    elementSlots(design).flatMap((slot) => {
      const value = values.get(slot) ?? placed.texts[slot];
      return value === undefined ? [] : [[slot, value]];
    }),
  );
  return {
    subject: values.get("subject") ?? "",
    preheader: values.get("preheader") ?? "",
    design,
    texts,
    schema: template.schema,
    sample: template.sample,
  };
}
