/**
 * Synced Saved sections in their place (docs/adr/0066): before anything else compiles, each
 * synced Element of a design becomes the section's Elements, and their text joins the
 * Template's Slots, so the rest of compile sees a design like any other.
 */
import type { BodyDesign, Element, VersionCheck } from "@livery/contract";
import type { Draft } from "./compile.ts";
import type { SlotOverrides } from "./locales.ts";

/** One Saved section, as a draft holds it: its Elements and their text. */
export interface DraftSection {
  design: BodyDesign;
  /** Element Slot → locale → Liquid source. */
  texts: SlotOverrides;
}

/**
 * `draft` with every synced Element replaced by its section's Elements, and the error checks
 * for those whose section isn't in the draft (left out of the design).
 */
export function placeSections(draft: Draft): { draft: Draft; checks: VersionCheck[] } {
  const sections = draft.sections ?? {};
  const checks: VersionCheck[] = [];
  const expand = (
    key: string,
    design: BodyDesign,
    slots: SlotOverrides,
  ): { design: BodyDesign; slots: SlotOverrides } => {
    if (!design.elements.some((element) => element.type === "synced")) return { design, slots };
    const elements: Element[] = [];
    let texts: SlotOverrides = slots;
    for (const element of design.elements) {
      if (element.type !== "synced") {
        elements.push(element);
        continue;
      }
      const section = Object.hasOwn(sections, element.sectionId)
        ? sections[element.sectionId]
        : undefined;
      if (!section) {
        checks.push({
          check: "design",
          level: "error",
          template: key,
          element: element.id,
          message: `${key}'s Body design: its synced section was deleted. Remove the block, or add the section again.`,
        });
        continue;
      }
      elements.push(...section.design.elements);
      texts = { ...texts, ...section.texts };
    }
    return { design: { ...design, elements }, slots: texts };
  };
  return {
    checks,
    draft: {
      ...draft,
      templates: draft.templates.map((template) => {
        if (!template.design) return template;
        const placed = expand(template.key, template.design, template.slots);
        return { ...template, design: placed.design, slots: placed.slots };
      }),
    },
  };
}
