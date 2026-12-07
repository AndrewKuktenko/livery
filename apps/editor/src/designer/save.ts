/**
 * Storing what the designer reports, the same way for a Workspace's email
 * (pages/template-body.tsx) and a common email (pages/common-email-page.tsx): the design first, if it changed, then each Element Slot's
 * text that changed. Each caller supplies its own routes.
 */
import { DEFAULT_LOCALE, canonicalJson, elementSlots, type BodyDesign } from "@livery/contract";
import { withText, type DesignerState, type ElementTexts } from "./model.ts";

/** What the API has, as far as this designer knows: what each save starts from. */
export interface StoredDesign {
  /** The design the designer shows as stored. */
  design: BodyDesign;
  /** The stored design, null for none: what a design write replaces. */
  own: BodyDesign | null;
  /** Its Element Slot text. */
  texts: ElementTexts;
}

/** A design's and its Element Slots' routes. */
export interface DesignRoutes {
  /** Writes the design; resolves to the Element Slots the API removed, as draft paths. */
  putDesign: (design: BodyDesign, replaces: BodyDesign | null) => Promise<string[]>;
  putText: (slot: string, locale: string, value: string) => Promise<void>;
  deleteText: (slot: string, locale: string) => Promise<void>;
}

/**
 * Stores `next` over `stored.current`, which it updates after each write that lands, so a save
 * that fails half way starts the next try from what's really stored. `start` is the text the
 * designer opened with: a default-language text changed from it is written after the other
 * languages' (a first save writes them all), so they read as written before the change, "French
 * still has the old text".
 */
export async function saveDesign(
  template: string,
  stored: { current: StoredDesign },
  next: DesignerState,
  routes: DesignRoutes,
  start: ElementTexts = {},
): Promise<void> {
  if (canonicalJson(next.design) !== canonicalJson(stored.current.design)) {
    const removed = await routes.putDesign(next.design, stored.current.own);
    // The API removes the Element Slots no design uses any more: they're gone here too.
    let texts = stored.current.texts;
    const prefix = `templates/${template}/slots/`;
    for (const path of removed) {
      const [slot = "", locale = ""] = path.slice(prefix.length).split("/");
      texts = withText(texts, slot, locale, "");
    }
    stored.current = { design: next.design, own: next.design, texts };
  }
  // Only the Elements in the design: the text of one just removed is the API's to keep or not.
  for (const slot of elementSlots(next.design)) {
    const locales = [
      ...new Set([
        ...Object.keys(next.texts[slot] ?? {}),
        ...Object.keys(stored.current.texts[slot] ?? {}),
      ]),
    ];
    const changed =
      (next.texts[slot]?.[DEFAULT_LOCALE] ?? "") !== (start[slot]?.[DEFAULT_LOCALE] ?? "");
    if (changed && locales.includes(DEFAULT_LOCALE)) {
      locales.splice(locales.indexOf(DEFAULT_LOCALE), 1);
      locales.push(DEFAULT_LOCALE);
    }
    for (const locale of locales) {
      const want = next.texts[slot]?.[locale] ?? "";
      if (want === (stored.current.texts[slot]?.[locale] ?? "")) continue;
      if (want === "") await routes.deleteText(slot, locale);
      else await routes.putText(slot, locale, want);
      stored.current = {
        ...stored.current,
        texts: withText(stored.current.texts, slot, locale, want),
      };
    }
  }
}
