/**
 * Saved sections as drafts (docs/adr/0066): each is `sections/{id}` in the drafts, its value
 * the stored `SectionContent` JSON, and compile takes them by ID. Kept apart from
 * saved-sections.ts, which reads Versions, so the drafts' readers can use it.
 */
import type { DraftSection } from "@livery/compile";
import {
  copyOfSection,
  DEFAULT_LOCALE,
  newElementId,
  syncedSections,
  type BodyDesign,
  type Element,
  type SectionContent,
} from "@livery/contract";
import { eq } from "drizzle-orm";
import type { WorkspaceTx } from "./db/client.ts";
import { savedSections } from "./db/schema.ts";

/** Draft path → value, as versions.ts's `Source`. */
type Paths = Record<string, string>;

export function parseContent(stored: string): SectionContent {
  return JSON.parse(stored) as SectionContent;
}

/** A section as compile takes it. */
export function draftSection(stored: string): DraftSection {
  const { design, texts } = parseContent(stored);
  return { design, texts };
}

/** The draft path a section is published under. */
export function sectionPath(id: string): string {
  return `sections/${id}`;
}

/** The Template a design's draft path is of (`templates/{key}/body-design`). */
export function designPathTemplate(path: string): string | undefined {
  return /^templates\/([^/]+)\/body-design$/.exec(path)?.[1];
}

/** The sections a stored design holds synced. */
export function sectionsInDesign(stored: string): string[] {
  return syncedSections(JSON.parse(stored) as BodyDesign);
}

async function sectionRows(tx: WorkspaceTx, workspaceId: string) {
  return tx
    .select({ id: savedSections.id, content: savedSections.content })
    .from(savedSections)
    .where(eq(savedSections.workspaceId, workspaceId));
}

/** Every section's draft, by ID, as compile takes them. */
export async function draftSections(
  tx: WorkspaceTx,
  workspaceId: string,
): Promise<Record<string, DraftSection>> {
  const rows = await sectionRows(tx, workspaceId);
  return Object.fromEntries(rows.map((row) => [row.id, draftSection(row.content)]));
}

/** Every section's draft by its draft path, for `readSource`. */
export async function sectionSources(tx: WorkspaceTx, workspaceId: string): Promise<Paths> {
  const rows = await sectionRows(tx, workspaceId);
  return Object.fromEntries(rows.map((row) => [sectionPath(row.id), row.content]));
}

/**
 * `design` with each synced Element replaced by a copy of its section's draft (new Element IDs),
 * and the copies' en-US text: what a design taken out of this Workspace's emails, such as a
 * Starter, holds instead of a reference to a section only this Workspace has. A section gone
 * leaves nothing in its place.
 */
export async function withSectionCopies(
  tx: WorkspaceTx,
  workspaceId: string,
  design: BodyDesign,
): Promise<{ design: BodyDesign; texts: Record<string, string> }> {
  if (syncedSections(design).length === 0) return { design, texts: {} };
  const sections = new Map(
    (await sectionRows(tx, workspaceId)).map((row) => [row.id, parseContent(row.content)]),
  );
  const texts: Record<string, string> = {};
  const elements = design.elements.flatMap((element): Element[] => {
    if (element.type !== "synced") return [element];
    const content = sections.get(element.sectionId);
    if (!content) return [];
    const copy = copyOfSection(content, newElementId);
    for (const [slot, locales] of Object.entries(copy.texts)) {
      const value = locales[DEFAULT_LOCALE];
      if (value !== undefined) texts[slot] = value;
    }
    return copy.elements;
  });
  return { design: { ...design, elements }, texts };
}

/**
 * `candidate` (a Selected publish's) with the sections its chosen Templates' designs hold synced
 * that it doesn't have yet, from `drafts`: a section goes live with the first email holding it.
 */
export function withNewSections(
  candidate: Paths,
  drafts: Paths,
  chosen: (path: string) => boolean,
): Paths {
  const added: Paths = { ...candidate };
  for (const [path, value] of Object.entries(candidate)) {
    if (!chosen(path) || designPathTemplate(path) === undefined) continue;
    for (const id of sectionsInDesign(value)) {
      const section = sectionPath(id);
      if (!Object.hasOwn(added, section) && Object.hasOwn(drafts, section)) {
        added[section] = drafts[section]!;
      }
    }
  }
  return added;
}
