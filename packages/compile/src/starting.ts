/**
 * Templates without a design compile as the design the editor opens them with (docs/adr/0076):
 * the logo, the body and a footer, unless the Layout draws the logo and the footer itself.
 */
import { startingDesign } from "@livery/contract";
import type { Draft } from "./compile.ts";
import { DEFAULT_THEME } from "./defaults.ts";
import { htmlProblems } from "./html.ts";

/** Fixed IDs for a starting design's Elements, so the same draft compiles the same bundle. */
const STARTING_IDS = { logo: "el_startlogo", body: "el_startbody", footer: "el_startfooter" };

/** Whether `slot` is the text of a starting design's Element, which compile adds itself. */
export function isStartingSlot(slot: string): boolean {
  return Object.values(STARTING_IDS).some((id) => slot.startsWith(`${id}.`));
}

/**
 * Whether the Layout hosts a starting design: `{{ slot.body }}` alone in its `<mj-text>`, where
 * a design goes (design.ts `placeDesign`), in a Layout that doesn't draw both the logo and the
 * footer itself (a starting design would add nothing there, so its body stays the body Slot).
 */
export function hostsStartingDesign(layout: string): boolean {
  if (!/<mj-text[^>]*>\s*\{\{\s*slot\.body\s*\}\}\s*<\/mj-text>/.test(layout)) return false;
  return !(/theme\.logoUrl/.test(layout) && /theme\.footer/.test(layout));
}

/** `draft` with each Template that has no design given its starting design and its text. */
export function withStartingDesigns(draft: Draft): Draft {
  if (!hostsStartingDesign(draft.layout)) return draft;
  const theme = { ...DEFAULT_THEME, ...draft.theme };
  return {
    ...draft,
    templates: draft.templates.map((template) => {
      if (template.design) return template;
      const bodies = template.slots["body"] ?? {};
      // A body with HTML an html Element refuses (a script, an iframe) stays the body Slot, as
      // it always compiled: its own checks still say what's wrong with it.
      if (Object.values(bodies).some((body) => htmlProblems(body).length > 0)) return template;
      const { design, texts } = startingDesign(
        bodies,
        { layout: draft.layout, theme },
        (role) => STARTING_IDS[role],
      );
      return { ...template, design, slots: { ...template.slots, ...texts } };
    }),
  };
}
