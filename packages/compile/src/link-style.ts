/**
 * A Text's link style (docs/adr/0095): the Brand's link colour (`linkColor`) on each link that
 * has no colour of its own (one whose words have a colour has theirs, `colouredLinks`), and no
 * underline where the Brand (`linkUnderline: off`) or the Text says so. Written inline, first in
 * the link's style, so a style the writer gave it still wins. With neither, the email is as it
 * was: the Layout's head colours links with the Primary.
 */
import { Parser } from "htmlparser2";
import { liquidShapesTag } from "./links.ts";

export interface LinkStyle {
  /** The links' colour, when the Brand sets one. */
  colour?: string;
  /** False: no underline. */
  underline: boolean;
}

/** `html` (a Text's Slot value, after `colouredLinks`) with its links in `style`. */
export function styledLinks(html: string, style: LinkStyle): string {
  const colour = style.colour?.trim();
  if (!colour && style.underline) return html;
  const tags: { start: number; end: number; coloured: boolean }[] = [];
  const parser = new Parser({
    onopentag(name, attributes) {
      if (name !== "a") return;
      tags.push({
        start: parser.startIndex,
        end: parser.endIndex + 1,
        coloured: /(^|;)\s*color\s*:/i.test(attributes.style ?? ""),
      });
    },
  });
  parser.end(html);
  let out = "";
  let at = 0;
  for (const { start, end, coloured } of tags) {
    const css = [
      colour && !coloured && /^[#\w(),.%\s-]+$/.test(colour) ? `color:${colour}` : "",
      style.underline ? "" : "text-decoration:none",
    ].filter(Boolean);
    out += html.slice(at, start) + withStyle(html.slice(start, end), css);
    at = end;
  }
  return out + html.slice(at);
}

/**
 * An opening tag with `css` in its style: after a colour `colouredLinks` put first, else first;
 * as it is when Liquid writes part of the tag (a detail in its address is fine).
 */
function withStyle(tag: string, css: string[]): string {
  if (css.length === 0 || liquidShapesTag(tag)) return tag;
  const styled = /\sstyle\s*=\s*(["'])/i.exec(tag);
  if (!styled) return `${tag.slice(0, -1)} style="${css.join(";")}">`;
  const from = styled.index + styled[0].length;
  // A colour put first by `colouredLinks` stays first.
  const lead = /^color:[^;"']*;?/.exec(tag.slice(from))?.[0] ?? "";
  const rest = tag.slice(from + lead.length);
  const joined = lead && !lead.endsWith(";") ? `${lead};` : lead;
  return `${tag.slice(0, from)}${joined}${css.join(";")}${rest.startsWith(styled[1]!) ? "" : ";"}${rest}`;
}
