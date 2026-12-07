/**
 * A text Element's paragraph spacing (docs/adr/0089). MJML gives every `<p>` 13 px above and
 * below, from a style in the head, so a text can't sit close to the block above or below it and
 * its paragraphs can't sit closer together. A text with `paragraphSpacing` has the margin
 * written on each of its paragraphs instead: that many pixels below each but the last, none
 * above the first or below the last. Each list's items but its last have it below them too.
 */
import { Parser } from "htmlparser2";

/** What a text's top level is made of, each with a margin of its own in a mail app. */
const BLOCKS: ReadonlySet<string> = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "blockquote",
]);

/**
 * `html` (a text Element's Slot value, Liquid and all) with `spacing` px between its top-level
 * paragraphs, headings and lists, and none above the first or below the last. The margin is
 * inline, first in the tag's `style`, so a margin the writer gave a paragraph still wins. A tag
 * with Liquid inside it is left as it is.
 */
export function spacedParagraphs(html: string, spacing: number): string {
  const tags: { start: number; end: number }[] = [];
  /** Each list's items but its last, at any depth: that much below each too. */
  const items: { start: number; end: number }[] = [];
  /** The open lists, innermost last, each with its items so far. */
  const lists: { depth: number; items: { start: number; end: number }[] }[] = [];
  let depth = 0;
  const parser = new Parser({
    onopentag(name) {
      if (depth === 0 && BLOCKS.has(name)) {
        tags.push({ start: parser.startIndex, end: parser.endIndex + 1 });
      }
      const list = lists.at(-1);
      if (name === "li" && list && list.depth === depth - 1) {
        list.items.push({ start: parser.startIndex, end: parser.endIndex + 1 });
      }
      if (name === "ul" || name === "ol") lists.push({ depth, items: [] });
      depth++;
    },
    onclosetag(name) {
      depth = Math.max(0, depth - 1);
      if ((name === "ul" || name === "ol") && lists.at(-1)?.depth === depth) {
        items.push(...lists.pop()!.items.slice(0, -1));
      }
    },
  });
  parser.end(html);

  const edits = [
    ...tags.map((tag, index) => ({
      ...tag,
      margin: index === tags.length - 1 ? "margin:0" : `margin:0 0 ${spacing}px`,
    })),
    ...items.map((item) => ({ ...item, margin: `margin:0 0 ${spacing}px` })),
  ].toSorted((a, b) => a.start - b.start);
  let out = "";
  let at = 0;
  for (const { start, end, margin } of edits) {
    out += html.slice(at, start) + withMargin(html.slice(start, end), margin);
    at = end;
  }
  return out + html.slice(at);
}

/** An opening tag with `margin` first in its style; as it is when Liquid writes part of it. */
function withMargin(tag: string, margin: string): string {
  if (/\{[{%]/.test(tag)) return tag;
  const styled = /\sstyle\s*=\s*(["'])/i.exec(tag);
  if (styled) {
    const from = styled.index + styled[0].length;
    return `${tag.slice(0, from)}${margin};${tag.slice(from)}`;
  }
  const name = /^<[a-z][a-z0-9]*/i.exec(tag)?.[0];
  return name ? `${name} style="${margin}"${tag.slice(name.length)}` : tag;
}
