/**
 * Headings in a Text with a size or line height of its own. The Text's `<mj-text>` gives its
 * words a size and a line height in pixels; a heading is a multiple of the size (2em, 1.5em,
 * 1.17em, as mail apps make them) but kept the line height in pixels, so a big heading's lines ran
 * into each other. Each `<h1>` to `<h3>` gets its size as a multiple and a line height in
 * proportion to it, first in its `style`, so one the writer gave it still wins. The designer's
 * canvas draws the same (email-html.css). A Text with neither set is left as it was.
 */
import { Parser } from "htmlparser2";

/** Each heading's size from its Text's, and its line height in proportion to its own size. */
export const HEADING_SIZES = {
  h1: "font-size:2em;line-height:1.2",
  h2: "font-size:1.5em;line-height:1.25",
  h3: "font-size:1.17em;line-height:1.3",
} as const;

/** `html` (a text Element's Slot value) with each `<h1>`–`<h3>` sized from the Text's own. */
export function sizedHeadings(html: string): string {
  const tags: { start: number; end: number; size: string }[] = [];
  const parser = new Parser({
    onopentag(name) {
      if (Object.hasOwn(HEADING_SIZES, name)) {
        tags.push({
          start: parser.startIndex,
          end: parser.endIndex + 1,
          size: HEADING_SIZES[name as keyof typeof HEADING_SIZES],
        });
      }
    },
  });
  parser.end(html);
  let out = "";
  let at = 0;
  for (const { start, end, size } of tags) {
    out += html.slice(at, start) + withStyle(html.slice(start, end), size);
    at = end;
  }
  return out + html.slice(at);
}

/** An opening tag with `css` first in its style; as it is when Liquid writes part of it. */
function withStyle(tag: string, css: string): string {
  if (/\{[{%]/.test(tag)) return tag;
  const styled = /\sstyle\s*=\s*(["'])/i.exec(tag);
  if (styled) {
    const from = styled.index + styled[0].length;
    return `${tag.slice(0, from)}${css};${tag.slice(from)}`;
  }
  const name = /^<[a-z][a-z0-9]*/i.exec(tag)?.[0];
  return name ? `${name} style="${css}"${tag.slice(name.length)}` : tag;
}
