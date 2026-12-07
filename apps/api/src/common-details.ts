/**
 * A common email's details (docs/adr/0105): the Account's Owners and Admins add, rename and
 * remove them in its draft as a Workspace's email has its own, and they go out with its next
 * revision. What a details write may not remove, and what an `own` copy needs of a revision's.
 */
import { DEFAULT_LOCALE, type CommonContent, type SlotUsingVariables } from "@livery/contract";
import { formatVariablePath, schemaDeclares } from "@livery/compile";
import { slotVariables } from "@livery/render";
import type { LockedElements } from "./locked-elements.ts";

type JsonSchema = Record<string, unknown>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A schema's top-level details, by key. */
export function propertiesOf(schema: JsonSchema): Record<string, unknown> {
  return isObject(schema.properties) ? schema.properties : {};
}

/**
 * The draft's texts that read a detail `schema` removes or renames: one the draft's details have
 * and `schema` doesn't, as a Workspace's details write is refused for (`variables_in_use`).
 * `texts` are the draft's as it would publish (its synced sections' included), with its subject
 * and preview text, in English and in every other language it's written in: each is named with
 * its locale.
 */
export function textsUsingRemovedDetails(
  key: string,
  draft: Pick<CommonContent, "schema" | "subject" | "preheader" | "texts" | "translations">,
  schema: JsonSchema,
): SlotUsingVariables[] {
  const found: SlotUsingVariables[] = [];
  const languages = { [DEFAULT_LOCALE]: draft, ...draft.translations };
  for (const [locale, { subject = "", preheader = "", texts }] of Object.entries(languages)) {
    for (const [slot, text] of Object.entries({ subject, preheader, ...texts })) {
      const removed = slotVariables(text)
        .filter((path) => schemaDeclares(draft.schema, path) && !schemaDeclares(schema, path))
        .map(formatVariablePath);
      if (removed.length === 0) continue;
      found.push({ template: key, slot, locale, variables: [...new Set(removed)].toSorted() });
    }
  }
  return found.toSorted((a, b) => a.slot.localeCompare(b.slot) || a.locale.localeCompare(b.locale));
}

/** Every string anywhere in a value: the Liquid a Locked Element may hold (a link, an image). */
function stringsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringsIn);
  if (isObject(value)) return Object.values(value).flatMap(stringsIn);
  return [];
}

/**
 * An `own` copy's details with the revision's that its Locked Elements read and it lacks, with
 * their examples, or undefined when it has them all. Every publish of the copy takes the Locked
 * Elements from the revision (docs/adr/0067), with their text in every language it has: without
 * their details it wouldn't compile.
 */
export function withLockedDetails(
  revision: Pick<CommonContent, "schema" | "sample">,
  locked: LockedElements,
  copy: { schema: JsonSchema; sample: Record<string, unknown> },
): { schema: JsonSchema; sample: Record<string, unknown> } | undefined {
  const theirs = propertiesOf(revision.schema);
  const mine = propertiesOf(copy.schema);
  const sources = [
    ...[...locked.texts.values()].flatMap((text) => Object.values(text)),
    ...locked.blocks.flatMap((b) => stringsIn(b.element)),
  ];
  const missing = new Set<string>();
  for (const source of sources) {
    for (const [name] of slotVariables(source)) {
      if (typeof name !== "string") continue;
      if (Object.hasOwn(theirs, name) && !Object.hasOwn(mine, name)) missing.add(name);
    }
  }
  if (missing.size === 0) return undefined;
  const properties = { ...mine };
  const sample = { ...copy.sample };
  for (const name of missing) {
    properties[name] = theirs[name];
    if (Object.hasOwn(revision.sample, name)) sample[name] = revision.sample[name];
  }
  return { schema: { ...copy.schema, type: "object", properties }, sample };
}
