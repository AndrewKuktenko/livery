/**
 * Saved sections (docs/adr/0066): a Workspace's named sets of Elements with their text, put
 * into its emails as a copy or synced. A section is a draft (`sections/{id}`), so a change to it
 * reaches the emails holding it synced at their next publish, and its own publish (the editor's)
 * publishes them with it. Deleting one gives each email whose draft holds it synced a copy in
 * its place, so deleting never changes an email.
 */
import {
  canonicalJson,
  copyOfSection,
  MAX_SAVED_SECTIONS,
  newElementId,
  syncedSections,
  type BodyDesign,
  type Element,
  type SavedSection,
  type SectionContent,
} from "@livery/contract";
import { and, asc, eq, inArray } from "drizzle-orm";
import { parseDesign } from "./body-designs.ts";
import type { WorkspaceTx } from "./db/client.ts";
import { bodyDesigns, savedSections, slotOverrides, templates } from "./db/schema.ts";
import { designPathTemplate, parseContent, sectionPath } from "./section-drafts.ts";
import { readVersion, type Source } from "./versions.ts";

type SectionRow = typeof savedSections.$inferSelect;

/** Why a section write was refused, for its route to answer with. */
export class SectionError extends Error {
  readonly status: 404 | 409;
  readonly code: string;
  constructor(status: 404 | 409, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const notFound = () => new SectionError(404, "not_found", "No such section in this Workspace");

/** A new section ID: `sec_` and 16 letters or digits. */
function newSectionId(): string {
  return `sec_${randomWord(16)}`;
}

function randomWord(length: number): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

/** A section's content as stored: the validated JSON, keys sorted, so equal content is equal text. */
function storedContent(content: SectionContent): string {
  return canonicalJson(content);
}

/**
 * The sections each Template's design holds synced, by section: in its drafts and in the newest
 * Version.
 */
async function sectionUsers(
  tx: WorkspaceTx,
  workspaceId: string,
): Promise<Map<string, Set<string>>> {
  const users = new Map<string, Set<string>>();
  const add = (key: string, design: BodyDesign) => {
    for (const id of syncedSections(design)) {
      let keys = users.get(id);
      if (!keys) users.set(id, (keys = new Set()));
      keys.add(key);
    }
  };
  const rows = await tx
    .select({ key: bodyDesigns.templateKey, design: bodyDesigns.design })
    .from(bodyDesigns)
    .where(eq(bodyDesigns.workspaceId, workspaceId));
  for (const row of rows) add(row.key, parseDesign(row.design));
  for (const [path, value] of Object.entries((await readVersion(tx, workspaceId))?.source ?? {})) {
    const key = designPathTemplate(path);
    if (key !== undefined) add(key, parseDesign(value));
  }
  return users;
}

/** The sections live now, by ID: their published content. */
async function liveSections(tx: WorkspaceTx, workspaceId: string): Promise<Source> {
  const source = (await readVersion(tx, workspaceId))?.source ?? {};
  return Object.fromEntries(
    Object.entries(source).filter(([path]) => path.startsWith("sections/")),
  );
}

async function toSections(
  tx: WorkspaceTx,
  workspaceId: string,
  rows: readonly SectionRow[],
): Promise<SavedSection[]> {
  if (rows.length === 0) return [];
  const users = await sectionUsers(tx, workspaceId);
  const live = await liveSections(tx, workspaceId);
  const names = new Map(
    (
      await tx
        .select({ key: templates.key, name: templates.name })
        .from(templates)
        .where(eq(templates.workspaceId, workspaceId))
    ).map((row) => [row.key, row.name]),
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    content: parseContent(row.content),
    usedIn: [...(users.get(row.id) ?? [])]
      .filter((key) => names.has(key))
      .toSorted()
      .map((key) => ({ template: key, name: names.get(key) ?? null })),
    unpublishedChanges: live[sectionPath(row.id)] !== row.content,
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function listSections(tx: WorkspaceTx, workspaceId: string): Promise<SavedSection[]> {
  const rows = await tx
    .select()
    .from(savedSections)
    .where(eq(savedSections.workspaceId, workspaceId))
    .orderBy(asc(savedSections.name), asc(savedSections.createdAt));
  return toSections(tx, workspaceId, rows);
}

async function sectionRow(
  tx: WorkspaceTx,
  workspaceId: string,
  id: string,
): Promise<SectionRow | undefined> {
  const [row] = await tx
    .select()
    .from(savedSections)
    .where(and(eq(savedSections.workspaceId, workspaceId), eq(savedSections.id, id)));
  return row;
}

export async function readSection(
  tx: WorkspaceTx,
  workspaceId: string,
  id: string,
): Promise<SavedSection> {
  const row = await sectionRow(tx, workspaceId, id);
  if (!row) throw notFound();
  return (await toSections(tx, workspaceId, [row]))[0]!;
}

export async function createSection(
  tx: WorkspaceTx,
  workspaceId: string,
  input: { name: string; content: SectionContent },
): Promise<SavedSection> {
  const count = await tx
    .select({ id: savedSections.id })
    .from(savedSections)
    .where(eq(savedSections.workspaceId, workspaceId));
  if (count.length >= MAX_SAVED_SECTIONS) {
    throw new SectionError(
      409,
      "too_many",
      `A Workspace keeps at most ${String(MAX_SAVED_SECTIONS)} sections: delete one first`,
    );
  }
  const id = newSectionId();
  await tx.insert(savedSections).values({
    id,
    workspaceId,
    name: input.name,
    content: storedContent(input.content),
  });
  return readSection(tx, workspaceId, id);
}

/** Renames a section or changes its content: a draft, live at its publish. */
export async function updateSection(
  tx: WorkspaceTx,
  workspaceId: string,
  id: string,
  update: { name?: string; content?: SectionContent },
): Promise<{ section: SavedSection; before: string | null; after: string | null }> {
  const row = await sectionRow(tx, workspaceId, id);
  if (!row) throw notFound();
  const content = update.content ? storedContent(update.content) : row.content;
  await tx
    .update(savedSections)
    .set({ name: update.name ?? row.name, content, updatedAt: new Date() })
    .where(and(eq(savedSections.workspaceId, workspaceId), eq(savedSections.id, id)));
  return { section: await readSection(tx, workspaceId, id), before: row.content, after: content };
}

/**
 * Deletes a section. Each design draft holding it synced gets a copy of its Elements in its
 * place, and the copy's text as its own Element Slots, so the email looks as it did.
 * Returns the content it had, for the audit log; throws `SectionError` 404 for none.
 */
export async function deleteSection(
  tx: WorkspaceTx,
  workspaceId: string,
  id: string,
): Promise<string> {
  const row = await sectionRow(tx, workspaceId, id);
  if (!row) throw notFound();
  const content = parseContent(row.content);
  const designs = await tx
    .select({
      id: bodyDesigns.id,
      key: bodyDesigns.templateKey,
      design: bodyDesigns.design,
    })
    .from(bodyDesigns)
    .where(eq(bodyDesigns.workspaceId, workspaceId));
  for (const design of designs) {
    const parsed = parseDesign(design.design);
    if (!syncedSections(parsed).includes(id)) continue;
    const copy = copyOfSection(content, newElementId);
    const elements = parsed.elements.flatMap((element): Element[] =>
      element.type === "synced" && element.sectionId === id ? copy.elements : [element],
    );
    await tx
      .update(bodyDesigns)
      .set({ design: JSON.stringify({ ...parsed, elements }) })
      .where(inArray(bodyDesigns.id, [design.id]));
    const values = Object.entries(copy.texts).flatMap(([slot, locales]) =>
      Object.entries(locales).map(([locale, value]) => ({
        workspaceId,
        templateKey: design.key,
        slot,
        locale,
        value,
      })),
    );
    if (values.length > 0) await tx.insert(slotOverrides).values(values);
  }
  await tx
    .delete(savedSections)
    .where(and(eq(savedSections.workspaceId, workspaceId), eq(savedSections.id, id)));
  return row.content;
}
