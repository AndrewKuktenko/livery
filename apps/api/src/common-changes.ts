/**
 * What a common email's Publish sends (docs/adr/0060): its draft, as it would publish, beside
 * its newest revision, in a manager's words: the subject, the preview text, each block added,
 * changed or removed, and the blocks Locked or unlocked. A text changed in another language than
 * English is a change of its own, with the language's name before it.
 */
import {
  canonicalJson,
  languageName,
  walkElements,
  type CommonChange,
  type CommonContent,
  type Element,
  type ElementType,
} from "@livery/contract";
import { propertiesOf } from "./common-details.ts";

const BLOCK_WORDS: Record<ElementType, string> = {
  logo: "Logo",
  text: "Text",
  button: "Button",
  image: "Image",
  divider: "Divider",
  spacer: "Spacer",
  social: "Social links",
  html: "Hand-written HTML",
  section: "Box",
  columns: "Columns",
  conditional: "Shown when",
  repeat: "Repeated rows",
  synced: "Section",
};

/** A block as two contents are compared by it: the Element, and its own words. */
interface Block {
  element: Element;
  /** Its words in English. */
  text: string;
  /** Its words in each other language that has some, by locale. */
  others: Record<string, string>;
}

/** An Element's own words among `texts`: each of its Element Slots' text. */
function wordsOf(texts: Readonly<Record<string, string>>, id: string): string {
  return Object.entries(texts)
    .filter(([slot]) => slot.startsWith(`${id}.`))
    .map(([, text]) => text)
    .join(" ");
}

/** Each Element, and its own words, by ID: what two contents are compared by. */
function blocksOf(content: CommonContent): Map<string, Block> {
  const blocks = new Map<string, Block>();
  walkElements(content.design.elements, (element) => {
    const others: Record<string, string> = {};
    for (const [locale, { texts }] of Object.entries(content.translations ?? {})) {
      const words = wordsOf(texts, element.id);
      if (words !== "") others[locale] = words;
    }
    // Its own fields only: a Box's change is the Box's, not each block inside it.
    const { children: _children, ...rest } = element as Element & { children?: unknown };
    blocks.set(element.id, {
      element: rest as Element,
      text: wordsOf(content.texts, element.id),
      others,
    });
  });
  return blocks;
}

/**
 * What changed in the other languages, each said by the language's name before `what` it is
 * ("French: Subject"), as the editor says a check's language (docs/adr/0119): a text a language
 * got, lost or has in other words. `was` and `now` hold each language's text, by locale.
 */
function languageChanges(
  was: Readonly<Record<string, string | undefined>>,
  now: Readonly<Record<string, string | undefined>>,
  what: (text: string) => string,
): CommonChange[] {
  const locales = [...new Set([...Object.keys(was), ...Object.keys(now)])].toSorted(
    (a, b) => languageName(a).localeCompare(languageName(b)) || a.localeCompare(b),
  );
  return locales.flatMap((locale): CommonChange[] => {
    const before = was[locale];
    const after = now[locale];
    if (before === after) return [];
    const kind = before === undefined ? "added" : after === undefined ? "removed" : "changed";
    return [{ kind, what: `${languageName(locale)}: ${what(after ?? before ?? "")}` }];
  });
}

/** Each other language's subject or preview text, by locale, where it has one. */
function translated(
  content: CommonContent,
  field: "subject" | "preheader",
): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(content.translations ?? {}).map(([locale, text]) => [locale, text[field]]),
  );
}

/** A block in a few words: its kind, and the start of its words ("Button “Get started”"). */
function blockName(element: Element, text: string): string {
  const words = text
    .replaceAll(/<[^>]*>/g, " ")
    .replaceAll(/\{\{[^}]*\}\}/g, "…")
    .replaceAll(/\s+/g, " ")
    .trim();
  const kind = BLOCK_WORDS[element.type];
  if (!words) return kind;
  const short = words.length > 40 ? `${words.slice(0, 39).trimEnd()}…` : words;
  return `${kind} “${short}”`;
}

/**
 * A block as it looks, whatever its ID: one that only took a new ID (put into a section, or back
 * out of one) is neither added nor removed. Its words in other languages are part of it.
 */
function look({ element, text, others }: Block): string {
  const english = `${canonicalJson({ ...element, id: "" })}\u0000${text}`;
  return Object.keys(others).length === 0 ? english : `${english}\u0000${canonicalJson(others)}`;
}

/** Whether a block is what it was in English: the Element, and its English words. */
function sameInEnglish(old: Block, block: Block): boolean {
  return canonicalJson([old.element, old.text]) === canonicalJson([block.element, block.text]);
}

/** Each detail by key: its definition and its example (docs/adr/0105). */
function detailsOf(content: CommonContent): Map<string, { definition: unknown; example: unknown }> {
  const properties = propertiesOf(content.schema);
  return new Map(
    Object.entries(properties).map(([key, definition]) => [
      key,
      { definition, example: content.sample[key] },
    ]),
  );
}

/** A field in words: its name, else its key ("Field “Resident name”"). */
function detailName(key: string, definition: unknown): string {
  const title = (definition as { title?: unknown } | null)?.title;
  return `Field “${typeof title === "string" && title.trim() ? title.trim() : key}”`;
}

/**
 * The details added, changed (renamed, another type or example) and removed, each by name (a
 * schema keeps no order of its own); "Details" alone for a change to the details that's none of
 * these (which ones are required, say).
 */
function detailChanges(published: CommonContent, draft: CommonContent): CommonChange[] {
  const before = detailsOf(published);
  const after = detailsOf(draft);
  const changes: CommonChange[] = [];
  for (const [key, detail] of after) {
    const old = before.get(key);
    if (!old) changes.push({ kind: "added", what: detailName(key, detail.definition) });
    else if (canonicalJson(old) !== canonicalJson(detail)) {
      changes.push({ kind: "changed", what: detailName(key, detail.definition) });
    }
  }
  for (const [key, detail] of before) {
    if (!after.has(key))
      changes.push({ kind: "removed", what: detailName(key, detail.definition) });
  }
  changes.sort((a, b) => a.what.localeCompare(b.what));
  if (changes.length === 0 && schemaRest(published) !== schemaRest(draft)) {
    changes.push({ kind: "changed", what: "Fields" });
  }
  return changes;
}

/** A schema but for its details: which are required, and the like. */
function schemaRest({ schema: { properties: _properties, ...others } }: CommonContent): string {
  return canonicalJson(others);
}

/** The changes from `published` (null before the first publish) to `draft`, in design order. */
export function commonChanges(
  published: CommonContent | null,
  draft: CommonContent,
): CommonChange[] {
  if (!published)
    return [{ kind: "added", what: "The whole email: workspaces get it for the first time" }];
  const changes: CommonChange[] = [];
  if (published.subject !== draft.subject) changes.push({ kind: "changed", what: "Subject" });
  changes.push(
    ...languageChanges(
      translated(published, "subject"),
      translated(draft, "subject"),
      () => "Subject",
    ),
  );
  if (published.preheader !== draft.preheader) {
    changes.push({ kind: "changed", what: "Preview text" });
  }
  changes.push(
    ...languageChanges(
      translated(published, "preheader"),
      translated(draft, "preheader"),
      () => "Preview text",
    ),
  );
  changes.push(...detailChanges(published, draft));
  const before = blocksOf(published);
  const after = blocksOf(draft);
  const gone = new Map<string, number>();
  for (const [id, block] of before) {
    if (!after.has(id)) gone.set(look(block), (gone.get(look(block)) ?? 0) + 1);
  }
  const kept = new Map<string, number>();
  for (const [id, block] of after) {
    const old = before.get(id);
    if (!old) {
      const same = gone.get(look(block)) ?? 0;
      if (same > 0) {
        gone.set(look(block), same - 1);
        kept.set(look(block), (kept.get(look(block)) ?? 0) + 1);
      } else changes.push({ kind: "added", what: blockName(block.element, block.text) });
    } else {
      if (!sameInEnglish(old, block)) {
        changes.push({ kind: "changed", what: blockName(block.element, block.text) });
      }
      // A block that stayed says each language whose words changed; one added or removed above
      // and below says itself once, its languages with it.
      changes.push(
        ...languageChanges(old.others, block.others, (words) => blockName(block.element, words)),
      );
    }
  }
  for (const [id, block] of before) {
    if (after.has(id)) continue;
    const moved = kept.get(look(block)) ?? 0;
    if (moved > 0) kept.set(look(block), moved - 1);
    else changes.push({ kind: "removed", what: blockName(block.element, block.text) });
  }
  const wasLocked = new Set(published.locked ?? []);
  const isLocked = new Set(draft.locked ?? []);
  for (const id of isLocked) {
    const block = after.get(id);
    if (!wasLocked.has(id) && block) {
      changes.push({ kind: "locked", what: blockName(block.element, block.text) });
    }
  }
  for (const id of wasLocked) {
    const block = after.get(id);
    if (!isLocked.has(id) && block) {
      changes.push({ kind: "unlocked", what: blockName(block.element, block.text) });
    }
  }
  return changes;
}
