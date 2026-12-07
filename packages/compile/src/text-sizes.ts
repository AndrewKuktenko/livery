/**
 * Words with a size of their own in a Text (docs/adr/0101): `<span style="font-size: 28px">`.
 * The Text's `<mj-text>` gives its lines a height in pixels (24 px in the default Layout), and a
 * word bigger than that would run into the line above it. Each such span gets a line height of
 * its own after its size, 1.25 times that size in pixels: the line it's on grows to hold it, and
 * a line of smaller words keeps the Text's own height. A span that sets a line height already,
 * or that Liquid writes part of, is left as it is. The designer's canvas draws the same
 * (email-html.css).
 */
import { textSize } from "@livery/contract";
import { Parser } from "htmlparser2";

/** A sized word's line height, as a multiple of its size. */
export const SIZED_LINE = 1.25;

/** `html` (a Text's Slot value) with each sized span given a line height that holds it. */
export function sizedWords(html: string): string {
  const tags: { start: number; end: number; size: number }[] = [];
  const parser = new Parser({
    onopentag(name, attributes) {
      if (name !== "span" || attributes.style === undefined) return;
      const declarations = new Map<string, string>();
      for (const declaration of attributes.style.split(";")) {
        const colon = declaration.indexOf(":");
        if (colon === -1) continue;
        declarations.set(
          declaration.slice(0, colon).trim().toLowerCase(),
          declaration.slice(colon + 1).trim(),
        );
      }
      const size = textSize(declarations.get("font-size"));
      if (size === undefined || declarations.has("line-height")) return;
      tags.push({ start: parser.startIndex, end: parser.endIndex + 1, size });
    },
  });
  parser.end(html);
  let out = "";
  let at = 0;
  for (const { start, end, size } of tags) {
    out += html.slice(at, start) + withLine(html.slice(start, end), size);
    at = end;
  }
  return out + html.slice(at);
}

/** A span's opening tag with a line height last in its style; as it is when Liquid writes part of it. */
function withLine(tag: string, size: number): string {
  if (/\{[{%]/.test(tag)) return tag;
  const styled = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
  if (!styled) return tag;
  const quote = styled[1] === undefined ? "'" : '"';
  const css = (styled[1] ?? styled[2] ?? "").trim().replace(/;\s*$/, "");
  const line = `line-height: ${String(size * SIZED_LINE)}px`;
  return `${tag.slice(0, styled.index)} style=${quote}${css}; ${line}${quote}${tag.slice(styled.index + styled[0].length)}`;
}
