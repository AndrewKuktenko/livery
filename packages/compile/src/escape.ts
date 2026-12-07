/** Every Liquid output and tag. */
const LIQUID_SPAN = /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g;

/**
 * Plain-text Liquid made safe to place in HTML: the text around the Liquid is HTML-escaped,
 * and the Liquid's own output is escaped at send by the HTML engine.
 */
export function escapeText(source: string): string {
  let escaped = "";
  let at = 0;
  for (const match of source.matchAll(LIQUID_SPAN)) {
    escaped += escape(source.slice(at, match.index)) + match[0];
    at = match.index + match[0].length;
  }
  return escaped + escape(source.slice(at));
}

export function escape(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
