import { randomBytes } from "node:crypto";
import { compile as compileConverter } from "html-to-text";
import { LOGO_CLASS } from "./design.ts";

/** Headings keep their case: upper-casing would also upper-case the Liquid inside them. */
const toText = compileConverter({
  wordwrap: false,
  selectors: [
    { selector: "img", format: "skip" },
    // The inbox preview text (MJML's `<mj-preview>`) is hidden in the HTML, so not in the text.
    { selector: 'div[style^="display:none"]', format: "skip" },
    // A logo, linked or not, has no words to show: a linked one would leave its address alone on
    // a line (design.ts gives the logo Element's image this class).
    { selector: `.${LOGO_CLASS}`, format: "skip" },
    { selector: "a", options: { hideLinkHrefIfSameAsText: true } },
    ...["h1", "h2", "h3", "h4", "h5", "h6"].map((selector) => ({
      selector,
      options: { uppercase: false },
    })),
    { selector: "table", options: { uppercaseHeaderCells: false } },
  ],
});

/** Every Liquid output and tag, so the converter never sees (or decodes, or re-cases) one. */
const LIQUID_SPAN = /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g;

/**
 * Compiled email HTML with Liquid placeholders → a plain-text alternative with the same Liquid
 * placeholders, which the SDK renders at send time like the HTML. Each Liquid span is swapped
 * for an opaque token around the conversion, as compile does around MJML, so link targets such
 * as `href="{{ url }}"` survive as `[{{ url }}]`.
 */
export function plainText(html: string): string {
  const nonce = randomBytes(6).toString("hex");
  const spans: string[] = [];
  const protectedHtml = html.replaceAll(LIQUID_SPAN, (span) => {
    spans.push(span);
    return `livery${nonce}liquid${spans.length - 1}x`;
  });
  return toText(protectedHtml)
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim()
    .replaceAll(
      new RegExp(`livery${nonce}liquid(\\d+)x`, "g"),
      (_, index: string) => spans[Number(index)] ?? "",
    );
}
