/**
 * What a Selected publish compiles (docs/adr/0047): the published Version's drafts with the
 * chosen parts taken from the current drafts, and turning such a Source back into compile's
 * `Draft`.
 */
import type { Draft, DraftSection, DraftTemplate } from "@livery/compile";
import { inSelection, type BodyDesign, type PublishSelection } from "@livery/contract";
import { parseDesign } from "./body-designs.ts";
import { draftSection, withNewSections } from "./section-drafts.ts";
import type { Source } from "./versions.ts";

/**
 * What a Selected publish compiles (docs/adr/0047): the published Version's drafts with the
 * chosen parts' paths taken from `drafts`, added, changed and removed. A part is a path's first
 * segment: a Template's (`templates/{key}` and everything under it), the Theme's, the Layout's
 * (with its Shared Slots), the Workspace details, and each Saved section's (`sections/{id}`).
 * The Publish review sorts the drafts the same way.
 * A deleted email (its Template gone from the drafts) is always taken: whatever is published
 * next leaves it out (docs/adr/0064).
 */
export function selectedSource(
  published: Source,
  drafts: Source,
  selection: PublishSelection,
): Source {
  const deleted = Object.keys(published)
    .filter((path) => /^templates\/[^/]+$/.test(path) && !Object.hasOwn(drafts, path))
    .map((path) => path.slice("templates/".length));
  const chosen = inSelection({
    ...selection,
    templates: [...new Set([...selection.templates, ...deleted])],
  });
  const candidate: Source = {};
  for (const [path, value] of Object.entries(published)) {
    if (!chosen(path)) candidate[path] = value;
  }
  for (const [path, value] of Object.entries(drafts)) {
    if (chosen(path)) candidate[path] = value;
  }
  // A Saved section not live yet goes live with the first chosen email holding it (docs/adr/0066).
  return withNewSections(candidate, drafts, chosen);
}

// Shared with the editor's Publish review, which fingerprints what it shows the same way.
export { inSelection, selectedPaths } from "@livery/contract";
/**
 * An empty record with no prototype. Template keys, Slot names and locales come from users, so
 * the records keyed by them must not inherit `constructor`, `toString` and the like.
 */
export function record<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

/**
 * The compile input a Source describes: the inverse of `readSource` in versions.ts, so a Version's
 * drafts (or a Selected publish's candidate) compile as `readDraft` would have compiled them.
 */
export function draftFromSource(source: Source): Draft {
  const layout = source.layout;
  if (layout === undefined) throw new Error("The drafts have no Layout");
  const theme = record<string>();
  const slots = record<Record<string, Record<string, string>>>();
  const designs = record<BodyDesign>();
  const sharedSlots = record<Record<string, string>>();
  const definitions = new Map<string, Omit<DraftTemplate, "key" | "slots">>();
  const details = record<string>();
  const sections = record<DraftSection>();

  for (const [path, value] of Object.entries(source)) {
    const parts = path.split("/");
    if (parts[0] === "details" && parts.length === 2) details[parts[1]!] = value;
    else if (parts[0] === "sections" && parts.length === 2)
      sections[parts[1]!] = draftSection(value);
    else if (parts[0] === "theme" && parts.length === 2) theme[parts[1]!] = value;
    else if (parts[0] === "templates" && parts.length === 2) {
      const { schema, sample } = JSON.parse(value) as Omit<DraftTemplate, "key" | "slots">;
      definitions.set(parts[1]!, { schema: schema ?? undefined, sample });
    } else if (parts[0] === "templates" && parts[2] === "slots" && parts.length === 5) {
      const [, key = "", , slot = "", locale = ""] = parts;
      ((slots[key] ??= record())[slot] ??= record())[locale] = value;
    } else if (parts[0] === "layout" && parts[1] === "slots" && parts.length === 4) {
      const [, , slot = "", locale = ""] = parts;
      (sharedSlots[slot] ??= record())[locale] = value;
    } else if (parts[0] === "templates" && parts[2] === "body-design" && parts.length === 3) {
      designs[parts[1]!] = parseDesign(value);
    }
  }

  return {
    layout,
    theme,
    sharedSlots,
    templates: [...definitions.keys()].toSorted().map((key) => ({
      key,
      ...definitions.get(key)!,
      slots: slots[key] ?? {},
      ...(designs[key] && { design: designs[key] }),
    })),
    details,
    sections,
  };
}
