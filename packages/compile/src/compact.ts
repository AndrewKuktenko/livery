/**
 * MJML's HTML without the bytes it writes only for people reading its source (ADR 0094): the
 * indentation and blank lines (about 30% of an email), the line breaks and doubled spaces inside
 * tags, and attributes left empty (`style=""`, `class=""`). Gmail cuts an email off at about
 * 102 KB of HTML, so those bytes are blocks an email can't have.
 *
 * Nothing a mail app draws changes:
 * - space between a tag's name and attributes is one space or one line break either way;
 * - a run of spaces and line breaks in text becomes one line break, which every mail app draws
 *   as the one space it drew the run as;
 * - space that is all there is between the tags of a table's own structure (`<table>`,
 *   `<tbody>`, `<tr>`, and before or after a cell) or in the `<head>` is never drawn, and goes.
 * Space between other tags stays (as one line break): between two things in a line it is a
 * space people see. Outlook's conditional comments hold HTML too and are treated the same.
 *
 * It runs on the shell, before Slot values take the place of their tokens, so nothing anyone
 * wrote is touched. HTML that keeps space as written (`<pre>`, `white-space: pre`) is returned
 * as it is.
 */
export function compactHtml(html: string): string {
  if (KEEPS_SPACE.test(html)) return html;
  return compact(html, { column: 0 });
}

/** HTML in which spaces and line breaks are drawn as written somewhere. */
const KEEPS_SPACE = /<(pre|textarea|listing|plaintext|xmp)\b|white-space\s*:\s*(pre|break-spaces)/i;

/**
 * No line of the result is longer than this unless one attribute is: SMTP takes lines of up to
 * 998 characters, and a Slot's value may add to the line its token is on.
 */
const LINE = 400;

type Token =
  | {
      kind: "tag";
      /** In lower case, for telling which tag it is. */
      name: string;
      /** As it was written (`o:AllowPNG`). */
      written: string;
      closing: boolean;
      attributes: string[];
      selfClosing: boolean;
    }
  | { kind: "text"; text: string }
  /** A comment, a doctype, or a `<style>`'s or `<script>`'s content: written as it is. */
  | { kind: "other"; text: string };

/** Tags whose content isn't HTML. */
const RAW_TEXT: ReadonlySet<string> = new Set(["style", "script"]);

/** After one of these opens, or before it closes, space alone is never drawn. */
const HOLDS_NO_TEXT: ReadonlySet<string> = new Set([
  "table",
  "tbody",
  "thead",
  "tfoot",
  "tr",
  "html",
  "head",
]);
/** After one of these closes, space alone is never drawn: what holds them holds no text. */
const INSIDE_NO_TEXT: ReadonlySet<string> = new Set([
  "tbody",
  "thead",
  "tfoot",
  "tr",
  "td",
  "th",
  "head",
  "body",
  "html",
]);
/** Before one of these opens, space alone is never drawn. */
const OPENS_IN_NO_TEXT: ReadonlySet<string> = new Set([
  "tbody",
  "thead",
  "tfoot",
  "tr",
  "td",
  "th",
  "head",
  "body",
]);

function compact(html: string, line: { column: number }): string {
  const tokens = tokenize(html);
  let out = "";
  const write = (text: string) => {
    out += text;
    const at = text.lastIndexOf("\n");
    line.column = at === -1 ? line.column + text.length : text.length - at - 1;
  };
  let inHead = false;
  tokens.forEach((token, index) => {
    if (token.kind === "other") {
      const conditional = /^<!--(\[if [^\]]*\]>)([\s\S]*)(<!\[endif\]-->)$/.exec(token.text);
      if (!conditional) return write(token.text);
      write(`<!--${conditional[1]!}`);
      write(compact(conditional[2]!, line));
      return write(conditional[3]!);
    }
    if (token.kind === "tag") {
      if (token.name === "head") inHead = !token.closing;
      write(`<${token.closing ? "/" : ""}${token.written}`);
      for (const attribute of token.attributes) {
        write(line.column + attribute.length >= LINE ? "\n" : " ");
        write(attribute);
      }
      // An unquoted value would take the slash as its own.
      const bare = token.selfClosing && !/["']$/.test(token.attributes.at(-1) ?? '"');
      return write(token.selfClosing ? (bare ? " />" : "/>") : ">");
    }
    if (token.text.trim() !== "") {
      return write(token.text.replaceAll(/[ \t\r\f]*\n\s*/g, "\n"));
    }
    const before = tokens[index - 1];
    const after = tokens[index + 1];
    const undrawn =
      inHead ||
      before === undefined ||
      (before.kind === "tag" &&
        (before.closing ? INSIDE_NO_TEXT : HOLDS_NO_TEXT).has(before.name)) ||
      (after?.kind === "tag" && (after.closing ? HOLDS_NO_TEXT : OPENS_IN_NO_TEXT).has(after.name));
    if (undrawn) {
      // Still a line's end where the line is long, at no cost in what's drawn.
      if (line.column >= LINE) write("\n");
      return;
    }
    write(token.text.includes("\n") ? "\n" : token.text);
  });
  return out;
}

/** `html` as tags, text between them, and what is written as it is. */
function tokenize(html: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  const rest = () => {
    tokens.push({ kind: "other", text: html.slice(at) });
    at = html.length;
  };
  while (at < html.length) {
    if (html.startsWith("<!--", at)) {
      const end = html.indexOf("-->", at + 4);
      if (end === -1) {
        rest();
        break;
      }
      tokens.push({ kind: "other", text: html.slice(at, end + 3) });
      at = end + 3;
    } else if (html[at] === "<" && /[!?]/.test(html[at + 1] ?? "")) {
      const end = html.indexOf(">", at);
      if (end === -1) {
        rest();
        break;
      }
      tokens.push({ kind: "other", text: html.slice(at, end + 1) });
      at = end + 1;
    } else if (html[at] === "<" && /[A-Za-z/]/.test(html[at + 1] ?? "")) {
      const tag = readTag(html, at);
      if (!tag) {
        rest();
        break;
      }
      tokens.push(tag.token);
      at = tag.end;
      if (!tag.token.closing && RAW_TEXT.has(tag.token.name)) {
        const close = html.toLowerCase().indexOf(`</${tag.token.name}`, at);
        if (close === -1) {
          rest();
          break;
        }
        // CSS (and script) has no line break inside a string, so indentation is only that.
        const content = html.slice(at, close).replaceAll(/\s*\n\s*/g, "\n");
        if (content !== "") tokens.push({ kind: "other", text: content });
        at = close;
      }
    } else {
      const next = html.indexOf("<", at + 1);
      const end = next === -1 ? html.length : next;
      const last = tokens.at(-1);
      // A `<` that opens no tag ("a < b") is text.
      if (last?.kind === "text") last.text += html.slice(at, end);
      else tokens.push({ kind: "text", text: html.slice(at, end) });
      at = end;
    }
  }
  return tokens;
}

/** The tag that starts at `at`, or undefined where it never ends. */
function readTag(
  html: string,
  start: number,
): { token: Extract<Token, { kind: "tag" }>; end: number } | undefined {
  let at = start + 1;
  const closing = html[at] === "/";
  if (closing) at++;
  const nameStart = at;
  while (at < html.length && !/[\s/>]/.test(html[at]!)) at++;
  const name = html.slice(nameStart, at).toLowerCase();
  const written = html.slice(nameStart, at);
  const attributes: string[] = [];
  let selfClosing = false;
  for (;;) {
    while (at < html.length && /\s/.test(html[at]!)) at++;
    if (at >= html.length) return undefined;
    if (html[at] === ">") break;
    if (html[at] === "/") {
      selfClosing = html[at + 1] === ">";
      at++;
      continue;
    }
    const attributeStart = at;
    // An attribute's name runs to a space, `=`, `/` or the tag's end (a leading `=` is its own).
    at++;
    while (at < html.length && !/[\s=/>]/.test(html[at]!)) at++;
    let attribute = html.slice(attributeStart, at);
    let after = at;
    while (after < html.length && /\s/.test(html[after]!)) after++;
    if (html[after] === "=") {
      after++;
      while (after < html.length && /\s/.test(html[after]!)) after++;
      const quote = html[after];
      let valueEnd: number;
      if (quote === '"' || quote === "'") {
        valueEnd = html.indexOf(quote, after + 1);
        if (valueEnd === -1) return undefined;
        valueEnd++;
      } else {
        valueEnd = after;
        while (valueEnd < html.length && !/[\s>]/.test(html[valueEnd]!)) valueEnd++;
      }
      attribute += `=${html.slice(after, valueEnd)}`;
      at = valueEnd;
    }
    if (!EMPTY.has(attribute.toLowerCase())) attributes.push(attribute);
  }
  return {
    token: { kind: "tag", name, written, closing, attributes, selfClosing },
    end: at + 1,
  };
}

/** Attributes that say nothing. */
const EMPTY: ReadonlySet<string> = new Set(['style=""', 'class=""', "style=''", "class=''"]);
