/**
 * The design a Template without one has (docs/adr/0076): the editor opens it, and a publish,
 * a preview and a test send compile it, so a pushed email is what a manager sees in the
 * designer before anyone edits it.
 */
import { elementSlotName, newElementId, type BodyDesign, type Element } from "./body-design.ts";
import { DEFAULT_LOCALE } from "./locale.ts";

/** Tags a text body can have and still be one text Element, exactly as it is. */
const SIMPLE_TAGS = new Set(["p", "br", "strong", "b", "em", "i", "u", "s", "a", "span"]);

/** A body of plain paragraphs (bold, italic, links, variables), with no Liquid tags. */
export function simpleBody(html: string): boolean {
  if (/\{%/.test(html)) return false;
  for (const [, name] of html.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9-]*)/g)) {
    if (!SIMPLE_TAGS.has(name!.toLowerCase())) return false;
  }
  // Comments, doctype and CDATA are more than paragraphs too.
  return !/<!/.test(html);
}

/** The look of the footer a first design gets: small grey lines, centred. */
export const STARTING_FOOTER_STYLE = {
  align: "center",
  color: "#6b7280",
  fontSize: 12,
  lineHeight: 18,
  padding: "16px 25px 24px",
} as const;

/** What a starting design is made from besides the body: the Layout and the Brand's values. */
export interface StartingDesignFrom {
  /** The Layout's MJML: one that draws the logo or the footer itself gets no Element for it. */
  layout: string | undefined;
  /** The Brand's values (`senderName`, `footer`), as the email is compiled with them. */
  theme: Readonly<Record<string, string | undefined>>;
}

/** A starting design and the text of its Element Slots: Slot → locale → text. */
export interface StartingDesign {
  design: BodyDesign;
  texts: Record<string, Record<string, string>>;
}

/**
 * The design a Template without one has: the Brand's logo, its text body (one text Element; HTML
 * with more than paragraphs or with Liquid tags, one HTML Element) in each locale it has one, and
 * a footer with the Brand's footer text (else the sender's name and "Questions? Just reply to
 * this email."). `bodies` is the Template's own body text by locale. The editor gives each
 * Element a new ID and stores it all at the first edit; compile gives fixed IDs (`newId`).
 */
export function startingDesign(
  bodies: Readonly<Record<string, string>>,
  from: StartingDesignFrom,
  newId: (role: "logo" | "body" | "footer") => string = () => newElementId(),
): StartingDesign {
  const layout = from.layout ?? "";
  const elements: Element[] = [];
  const texts: Record<string, Record<string, string>> = {};
  const put = (slot: string, locale: string, value: string) => {
    if (value !== "") (texts[slot] ??= {})[locale] = value;
  };
  if (!/theme\.logoUrl/.test(layout)) elements.push({ id: newId("logo"), type: "logo" });

  const entries = Object.entries(bodies);
  if (!entries.some(([locale]) => locale === DEFAULT_LOCALE)) entries.push([DEFAULT_LOCALE, ""]);
  const simple = entries.every(([, value]) => simpleBody(value));
  const id = newId("body");
  elements.push(simple ? { id, type: "text" } : { id, type: "html" });
  const slot = elementSlotName(id, simple ? "text" : "html");
  for (const [locale, value] of entries) put(slot, locale, value);

  if (!/theme\.footer/.test(layout)) {
    const footer = newId("footer");
    elements.push({ id: footer, type: "text", style: STARTING_FOOTER_STYLE });
    put(elementSlotName(footer, "text"), DEFAULT_LOCALE, startingFooter(from.theme));
  }
  return { design: { version: 1, elements }, texts };
}

/** The footer's words: the Brand's footer, else the sender's name and an invitation to reply. */
function startingFooter(theme: StartingDesignFrom["theme"]): string {
  const footer = theme.footer?.trim();
  if (footer) return footer;
  const name = theme.senderName?.trim();
  return name
    ? `${escapeText(name)} · Questions? Just reply to this email.`
    : "Questions? Just reply to this email.";
}

/** Text as HTML: `&`, `<` and `>` escaped. */
function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
