/**
 * An Account's Saved sections (docs/adr/0079): a named set of Elements with their text, saved in
 * one common email and put into any of them, as a copy or synced. A common email's draft holds a
 * synced section as one synced Element, as a Workspace's email does (docs/adr/0066); its publish
 * puts the section's Elements in its place (`expandAccountSections`), Locked (docs/adr/0067), so
 * every Workspace gets them as content from the Account it can't change. Changing the section
 * changes the draft of every common email holding it, for its next publish.
 */
import { createHash } from "node:crypto";
import {
  canonicalJson,
  childLists,
  DEFAULT_LOCALE,
  elementIds,
  MAX_SAVED_SECTIONS,
  syncedSections,
  walkElements,
  type CommonContent,
  type Element,
  type SavedSection,
  type SectionContent,
} from "@livery/contract";
import { and, asc, eq } from "drizzle-orm";
import type { WorkspaceTx } from "./db/client.ts";
import { accountSections, commonTemplates } from "./db/schema.ts";

type SectionRow = typeof accountSections.$inferSelect;

/** Why an Account section write was refused, for its route to answer with. */
export class AccountSectionError extends Error {
  readonly status: 404 | 409;
  readonly code: string;
  constructor(status: 404 | 409, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const notFound = () => new AccountSectionError(404, "not_found", "No such section in this account");

function newSectionId(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `sec_${Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("")}`;
}

function parse(stored: string): SectionContent {
  return JSON.parse(stored) as SectionContent;
}

/** The Account's sections, by ID, as stored. */
export async function accountSectionContents(
  tx: WorkspaceTx,
  accountId: string,
): Promise<Map<string, SectionContent>> {
  const rows = await tx
    .select({ id: accountSections.id, content: accountSections.content })
    .from(accountSections)
    .where(eq(accountSections.accountId, accountId));
  return new Map(rows.map((row) => [row.id, parse(row.content)]));
}

/**
 * The Element an Account section's Element `id` becomes in a common email, where the synced
 * Element `syncedId` holds it: the same every publish, so its Lock and the Workspaces' copies
 * keep following it.
 */
function placedId(syncedId: string, id: string): string {
  return `el_${createHash("sha256").update(`${syncedId}:${id}`).digest("hex").slice(0, 20)}`;
}

/** The section's Elements under the IDs `rename` gives, and their en-US text under them. */
function placed(
  content: SectionContent,
  rename: (id: string) => string,
): { elements: Element[]; texts: Record<string, string> } {
  const ids = new Map<string, string>();
  walkElements(content.design.elements, (element) => ids.set(element.id, rename(element.id)));
  const renamed = (element: Element): Element => {
    const id = ids.get(element.id) ?? element.id;
    if (element.type === "columns") {
      return { ...element, id, children: element.children.map((column) => column.map(renamed)) };
    }
    if (childLists(element).length > 0) {
      const { children } = element as Element & { children: Element[] };
      return { ...element, id, children: children.map(renamed) } as Element;
    }
    return { ...element, id };
  };
  const texts: Record<string, string> = {};
  for (const [slot, locales] of Object.entries(content.texts)) {
    const dot = slot.indexOf(".");
    const owner = ids.get(slot.slice(0, dot));
    const text = locales[DEFAULT_LOCALE];
    if (owner && text !== undefined) texts[`${owner}${slot.slice(dot)}`] = text;
  }
  return { elements: content.design.elements.map(renamed), texts };
}

/**
 * `content` with each synced Account section in its place: the section's Elements, Locked, with
 * their text. What a common email publishes, previews and sends a test of. A synced Element whose
 * section is gone stays, and compile says so.
 */
export function expandAccountSections(
  content: CommonContent,
  sections: ReadonlyMap<string, SectionContent>,
): CommonContent {
  if (syncedSections(content.design).length === 0) return content;
  const texts = { ...content.texts };
  const locked = new Set(content.locked ?? []);
  const elements = content.design.elements.flatMap((element): Element[] => {
    if (element.type !== "synced") return [element];
    const section = sections.get(element.sectionId);
    if (!section) return [element];
    const { elements: inPlace, texts: theirs } = placed(section, (id) => placedId(element.id, id));
    Object.assign(texts, theirs);
    for (const placedElement of inPlace) locked.add(placedElement.id);
    return inPlace;
  });
  const design = { ...content.design, elements };
  const ids = [...elementIds(design)].filter((id) => locked.has(id));
  const { locked: _locked, ...rest } = content;
  return { ...rest, design, texts, ...(ids.length > 0 && { locked: ids }) };
}

/** The common emails holding each section synced, in their drafts: key and name. */
async function sectionUsers(tx: WorkspaceTx, accountId: string) {
  const rows = await tx
    .select({ key: commonTemplates.key, name: commonTemplates.name, draft: commonTemplates.draft })
    .from(commonTemplates)
    .where(eq(commonTemplates.accountId, accountId))
    .orderBy(asc(commonTemplates.name));
  const users = new Map<string, { template: string; name: string }[]>();
  for (const row of rows) {
    for (const id of syncedSections(row.draft.design)) {
      const list = users.get(id) ?? [];
      list.push({ template: row.key, name: row.name });
      users.set(id, list);
    }
  }
  return users;
}

async function toSections(
  tx: WorkspaceTx,
  accountId: string,
  rows: readonly SectionRow[],
): Promise<SavedSection[]> {
  if (rows.length === 0) return [];
  const users = await sectionUsers(tx, accountId);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    content: parse(row.content),
    usedIn: users.get(row.id) ?? [],
    // Not a draft of its own: a common email's publish takes it (docs/adr/0079).
    unpublishedChanges: false,
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function listAccountSections(
  tx: WorkspaceTx,
  accountId: string,
): Promise<SavedSection[]> {
  const rows = await tx
    .select()
    .from(accountSections)
    .where(eq(accountSections.accountId, accountId))
    .orderBy(asc(accountSections.name), asc(accountSections.createdAt));
  return toSections(tx, accountId, rows);
}

async function sectionRow(tx: WorkspaceTx, accountId: string, id: string) {
  const [row] = await tx
    .select()
    .from(accountSections)
    .where(and(eq(accountSections.accountId, accountId), eq(accountSections.id, id)));
  return row;
}

export async function readAccountSection(
  tx: WorkspaceTx,
  accountId: string,
  id: string,
): Promise<SavedSection> {
  const row = await sectionRow(tx, accountId, id);
  if (!row) throw notFound();
  return (await toSections(tx, accountId, [row]))[0]!;
}

export async function createAccountSection(
  tx: WorkspaceTx,
  accountId: string,
  input: { name: string; content: SectionContent },
): Promise<SavedSection> {
  const count = await tx
    .select({ id: accountSections.id })
    .from(accountSections)
    .where(eq(accountSections.accountId, accountId));
  if (count.length >= MAX_SAVED_SECTIONS) {
    throw new AccountSectionError(
      409,
      "too_many",
      `An account keeps at most ${String(MAX_SAVED_SECTIONS)} sections: delete one first`,
    );
  }
  const id = newSectionId();
  await tx
    .insert(accountSections)
    .values({ id, accountId, name: input.name, content: canonicalJson(input.content) });
  return readAccountSection(tx, accountId, id);
}

/** Renames a section or changes its content: each common email holding it shows the change. */
export async function updateAccountSection(
  tx: WorkspaceTx,
  accountId: string,
  id: string,
  update: { name?: string; content?: SectionContent },
): Promise<SavedSection> {
  const row = await sectionRow(tx, accountId, id);
  if (!row) throw notFound();
  await tx
    .update(accountSections)
    .set({
      name: update.name ?? row.name,
      content: update.content ? canonicalJson(update.content) : row.content,
      updatedAt: new Date(),
    })
    .where(and(eq(accountSections.accountId, accountId), eq(accountSections.id, id)));
  return readAccountSection(tx, accountId, id);
}

/**
 * Deletes a section. Each common email's draft holding it synced gets its Elements in its place,
 * Locked, with their text, as its publish put them, so no email changes.
 */
export async function deleteAccountSection(
  tx: WorkspaceTx,
  accountId: string,
  id: string,
): Promise<void> {
  const row = await sectionRow(tx, accountId, id);
  if (!row) throw notFound();
  const content = parse(row.content);
  const drafts = await tx
    .select({ id: commonTemplates.id, draft: commonTemplates.draft })
    .from(commonTemplates)
    .where(eq(commonTemplates.accountId, accountId))
    // Each draft is read, then written whole: no other writer of it in between.
    .for("update");
  for (const common of drafts) {
    if (!syncedSections(common.draft.design).includes(id)) continue;
    // In its place as its publish puts it: the same Elements, Locked, so the next publish
    // changes nothing in any Workspace.
    const draft = expandAccountSections(common.draft, new Map([[id, content]]));
    await tx.update(commonTemplates).set({ draft }).where(eq(commonTemplates.id, common.id));
  }
  await tx
    .delete(accountSections)
    .where(and(eq(accountSections.accountId, accountId), eq(accountSections.id, id)));
}
