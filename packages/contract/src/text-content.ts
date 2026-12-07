/**
 * What the editor can show of a Text's content (docs/adr/0098). A Text's Element Slot holds HTML
 * with Liquid in it; the editor shows it as rich text: paragraphs, headings (three levels),
 * lists, line breaks, links, bold, italic, underline, strikethrough, a colour, a size, an
 * alignment and variables. `readText` reads any HTML into that and writes it back in the one form the editor
 * writes (`kept`), saying what it had to leave out (`lost`). The editor opens `kept`, the API
 * warns a caller whose content loses something, and both ask this one rule. No DOM here: it
 * runs in the API and in the browser alike.
 */

/** What a Text's content can hold that the editor can't show, by kind. */
export const TEXT_LOSSES = ["rules", "picture", "table", "styles", "other"] as const;
export type TextLoss = (typeof TEXT_LOSSES)[number];

/** Each kind of loss in a manager's words, as the editor says it. */
const LOSS_WORDS: Readonly<Record<TextLoss, string>> = {
  rules: "rules that show words only to some people",
  picture: "a picture",
  table: "a table",
  styles: "text sizes, fonts or spacing",
  other: "some other formatting",
};

/** Each kind of loss as a developer reads it, in the API's warning. */
const LOSS_CODE_WORDS: Readonly<Record<TextLoss, string>> = {
  rules: "Liquid tags ({% … %})",
  picture: "an image (img)",
  table: "a table",
  styles: "styles other than a colour, a size in whole pixels and an alignment",
  other: "elements other than p, h1 to h3, ul, ol, li, br, a, strong, em, u, s and span",
};

/** A Text's content as the editor reads it. */
export interface TextRead {
  /** The content in the form the editor writes: what it stores after an edit. */
  kept: string;
  /** What the editor can't show, and so drops on an edit; none when it shows everything. */
  lost: TextLoss[];
}

interface Marks {
  link?: string;
  color?: string;
  /** A size in whole pixels, `28px` (docs/adr/0101). */
  size?: string;
  underline?: boolean;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
}
type Inline =
  | { kind: "text"; text: string; marks: Marks }
  | { kind: "liquid"; source: string; marks: Marks }
  | { kind: "br" };
type Align = "left" | "center" | "right";
type Block =
  | { kind: "text"; tag: "p" | "h1" | "h2" | "h3"; align?: Align; inlines: Inline[] }
  | { kind: "list"; tag: "ul" | "ol"; start?: number; items: Block[][] };

/** Every Liquid output (`{{ … }}`) and tag (`{% … %}`). */
const LIQUID = /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g;
/** What stands for the Liquid numbered `n` while the HTML is read: no HTML has these. */
const TOKEN = /(\d+)/g;
const HTML =
  /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|[^<]+|</g;
const ATTRIBUTE = /([^\s"'=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g;

/** Elements dropped with what they hold. */
const DROPPED: ReadonlySet<string> = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "applet",
  "form",
  "select",
  "textarea",
  "button",
  "title",
  "head",
  "noscript",
  "template",
  "svg",
  "math",
  "video",
  "audio",
  "canvas",
]);
const VOID: ReadonlySet<string> = new Set([
  "br",
  "img",
  "hr",
  "input",
  "meta",
  "link",
  "base",
  "col",
  "source",
  "track",
  "wbr",
]);
const TEXT_BLOCKS: ReadonlySet<string> = new Set(["p", "h1", "h2", "h3"]);
/**
 * Blocks that look like nothing of their own: what they hold shows the same as it is, and words
 * right inside one become a paragraph (which has margins: then something is lost).
 */
const SOFT_BLOCKS: ReadonlySet<string> = new Set([
  "div",
  "center",
  "section",
  "article",
  "header",
  "footer",
]);
/** Blocks the editor has no like of: each becomes a paragraph. */
const OTHER_BLOCKS: ReadonlySet<string> = new Set([
  ...SOFT_BLOCKS,
  "h4",
  "h5",
  "h6",
  "blockquote",
  "pre",
  "address",
  "tr",
  "td",
  "th",
  "caption",
  "dt",
  "dd",
]);
const TABLE_PARTS: ReadonlySet<string> = new Set([
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
  "caption",
  "col",
  "colgroup",
]);
const MARK_TAGS: Readonly<Record<string, keyof Marks>> = {
  strong: "bold",
  b: "bold",
  em: "italic",
  i: "italic",
  u: "underline",
  s: "strike",
  strike: "strike",
  del: "strike",
};
/** Attributes that change nothing a reader sees in an email: left out without a word. */
const QUIET_ATTRIBUTES: ReadonlySet<string> = new Set([
  "class",
  "id",
  "target",
  "rel",
  "title",
  "name",
  "lang",
  "dir",
]);

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  reg: "®",
  trade: "™",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bull: "•",
  middot: "·",
  laquo: "«",
  raquo: "»",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
  deg: "°",
  times: "×",
  divide: "÷",
  plusmn: "±",
  frac12: "½",
  sect: "§",
  para: "¶",
  dagger: "†",
  larr: "←",
  rarr: "→",
  uarr: "↑",
  darr: "↓",
  check: "✓",
  star: "☆",
  zwnj: "‌",
  zwj: "‍",
  shy: "­",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
};

/** An element open while the HTML is read. */
interface Open {
  tag: string;
  /** The marks its words had before it opened. */
  marks: Marks;
  /** The block it opened, closed with it. */
  block?: "text" | "list" | "item";
}

/**
 * `value` as the editor reads it: in the form the editor writes, with what it can't show left
 * out and named. Reading what it wrote gives the same back, letter for letter.
 */
export function readText(value: string): TextRead {
  const lost = new Set<TextLoss>();
  const sources: string[] = [];
  const html = value.replace(LIQUID, (liquid) => `${sources.push(liquid) - 1}`);
  const restore = (text: string) => text.replace(TOKEN, (_, n: string) => sources[Number(n)] ?? "");

  /** The lists of blocks being filled: the top, then each open list item's. */
  const lists: Block[][] = [[]];
  /** The open `ul`s and `ol`s, innermost last. */
  const openLists: Extract<Block, { kind: "list" }>[] = [];
  /** The paragraph or heading being filled, if one is open. */
  let current: Extract<Block, { kind: "text" }> | undefined;
  /** Whether `current` was opened by words outside any block (no `<p>` of its own). */
  let bare = false;
  /** Whether `current` is no paragraph at all while it's empty (a `<div>` around other blocks). */
  let soft = false;
  /** Whether words were found outside any block at the top, and whether a block was. */
  let bareAtTop = false;
  let blockAtTop = false;
  let marks: Marks = {};
  const stack: Open[] = [];
  let dropping: string | undefined;

  const blocks = () => lists.at(-1)!;
  const closeText = () => {
    if (!current) return;
    trimInlines(current.inlines);
    // Words outside a block that came to nothing (a line break between blocks) are no paragraph.
    if (soft && current.inlines.length > 0) lost.add("other");
    if (!((bare || soft) && current.inlines.length === 0)) {
      blocks().push(current);
      if (lists.length === 1) {
        if (bare) bareAtTop = true;
        else blockAtTop = true;
      }
    }
    current = undefined;
    bare = false;
    soft = false;
  };
  /** Ends the open `<p>` or heading, as a browser does where another block starts inside it. */
  const endParagraph = () => {
    const at = stack.findLastIndex((entry) => entry.block !== undefined);
    const entry = stack[at];
    if (entry?.block !== "text" || !TEXT_BLOCKS.has(entry.tag)) return;
    marks = entry.marks;
    stack.splice(at);
  };
  const openText = (tag: "p" | "h1" | "h2" | "h3", align?: Align) => {
    closeText();
    current = { kind: "text", tag, inlines: [], ...(align ? { align } : {}) };
  };
  const inline = (item: Inline) => {
    if (!current) {
      // Between a list's items, and between blocks, only words count.
      if (item.kind === "text" && item.text.trim() === "") return;
      if (item.kind === "br") return;
      if (openLists.length > 0 && lists.length === openLists.length) return;
      openText("p");
      bare = true;
    }
    current!.inlines.push(item);
  };
  const text = (raw: string) => {
    // Liquid in the words: outputs are variables, tags are rules the editor can't show.
    let at = 0;
    for (const match of raw.matchAll(TOKEN)) {
      words(raw.slice(at, match.index));
      const source = sources[Number(match[1])] ?? "";
      if (source.startsWith("{%")) lost.add("rules");
      else inline({ kind: "liquid", source, marks });
      at = match.index + match[0].length;
    }
    words(raw.slice(at));
  };
  const words = (raw: string) => {
    if (raw === "") return;
    const decoded = raw.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (entity, name: string) => {
      if (name.startsWith("#")) {
        const code =
          name[1] === "x" || name[1] === "X"
            ? Number.parseInt(name.slice(2), 16)
            : Number.parseInt(name.slice(1), 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
      }
      const known = ENTITIES[name] ?? ENTITIES[name.toLowerCase()];
      if (known === undefined) lost.add("other");
      return known ?? entity;
    });
    inline({ kind: "text", text: decoded.replace(/[ \t\n\r\f]+/g, " "), marks });
  };

  for (const match of html.matchAll(HTML)) {
    const [whole, closing, rawTag, rawAttributes] = match;
    if (rawTag === undefined) {
      if (dropping) continue;
      if (whole.startsWith("<!--")) {
        // Liquid in a comment is still Liquid; the comment itself shows nothing.
        if (TOKEN.test(whole)) lost.add("other");
        TOKEN.lastIndex = 0;
        continue;
      }
      text(whole);
      continue;
    }
    const tag = rawTag.toLowerCase();
    if (dropping) {
      if (closing && tag === dropping) dropping = undefined;
      continue;
    }
    if (closing) {
      const at = stack.findLastIndex((open) => open.tag === tag);
      if (at === -1) continue;
      for (const open of stack.splice(at).toReversed()) {
        marks = open.marks;
        if (open.block === "text") closeText();
        if (open.block === "item") {
          closeText();
          lists.pop();
        }
        if (open.block === "list") {
          closeText();
          openLists.pop();
        }
      }
      continue;
    }
    const attributes = readAttributes(rawAttributes ?? "", restore);
    if (DROPPED.has(tag)) {
      lost.add("other");
      if (!whole.endsWith("/>")) dropping = tag;
      continue;
    }
    if (TABLE_PARTS.has(tag)) lost.add("table");
    for (const name of attributes.keys()) {
      if (name === "style" || QUIET_ATTRIBUTES.has(name) || name.startsWith("data-")) continue;
      if (tag === "a" && name === "href") continue;
      if (tag === "ol" && name === "start") continue;
      if (tag === "font" && name === "color") continue;
      if (TABLE_PARTS.has(tag) || tag === "img") continue;
      lost.add(name.startsWith("on") ? "other" : "styles");
    }
    const style = readStyle(attributes.get("style"), lost);
    const open: Open = { tag, marks };

    if (tag === "br") {
      inline({ kind: "br" });
      continue;
    }
    if (tag === "img") {
      lost.add("picture");
      continue;
    }
    if (VOID.has(tag)) {
      lost.add("other");
      continue;
    }
    if (TEXT_BLOCKS.has(tag) || OTHER_BLOCKS.has(tag)) {
      // A paragraph ends at the next block, as a browser reads it.
      endParagraph();
      if (OTHER_BLOCKS.has(tag) && !SOFT_BLOCKS.has(tag) && !TABLE_PARTS.has(tag)) {
        lost.add("other");
      }
      const align = alignOf(style, lost);
      openText(TEXT_BLOCKS.has(tag) ? (tag as "p" | "h1" | "h2" | "h3") : "p", align);
      soft = !TEXT_BLOCKS.has(tag);
      open.block = "text";
      open.marks = marks;
      // A block's colour or weight is its words'.
      const next: Marks = { ...marks };
      styleMarks(style, next);
      marks = next;
      leftover(style, lost);
      stack.push(open);
      continue;
    }
    if (tag === "ul" || tag === "ol") {
      endParagraph();
      closeText();
      open.marks = marks;
      const start = tag === "ol" ? Number(attributes.get("start") ?? "1") : 1;
      const list: Extract<Block, { kind: "list" }> = {
        kind: "list",
        tag,
        items: [],
        ...(Number.isInteger(start) && start !== 1 ? { start } : {}),
      };
      // A list right inside a list (no item around it) is the last item's, as browsers show it.
      blocks().push(list);
      if (lists.length === 1) blockAtTop = true;
      openLists.push(list);
      open.block = "list";
      if (style.size > 0) lost.add("styles");
      stack.push(open);
      continue;
    }
    if (tag === "li") {
      const list = openLists.at(-1);
      if (!list) {
        // An item with no list: a paragraph.
        lost.add("other");
        openText("p");
        open.block = "text";
        stack.push(open);
        continue;
      }
      // An item ends at the next one.
      const inItem = stack.findLastIndex((entry) => entry.block === "item");
      const inList = stack.findLastIndex((entry) => entry.block === "list");
      if (inItem > inList) {
        closeText();
        marks = stack[inItem]!.marks;
        stack.splice(inItem);
        lists.pop();
        open.marks = marks;
      }
      closeText();
      const item: Block[] = [];
      list.items.push(item);
      lists.push(item);
      open.block = "item";
      if (style.size > 0) lost.add("styles");
      stack.push(open);
      continue;
    }

    // Inline: what it says of its words becomes their marks; anything else is only its words.
    const next: Marks = { ...marks };
    const mark = MARK_TAGS[tag];
    if (mark === "bold" || mark === "italic" || mark === "underline" || mark === "strike") {
      next[mark] = true;
    } else if (tag === "a") {
      const href = attributes.get("href");
      if (href !== undefined && href.trim() !== "") next.link = href;
    } else if (tag === "font") {
      const colour = attributes.get("color")?.trim();
      if (colour) next.color = colour;
    } else if (tag !== "span") {
      lost.add(
        tag === "sup" || tag === "sub" || tag === "small" || tag === "big" ? "styles" : "other",
      );
    }
    styleMarks(style, next);
    leftover(style, lost);
    marks = next;
    if (!whole.endsWith("/>")) stack.push(open);
    else marks = open.marks;
  }
  closeText();

  const top = lists[0]!;
  // Words outside any block beside blocks: the editor gives them a paragraph, and its margins.
  if (bareAtTop && (blockAtTop || top.length > 1)) lost.add("styles");
  const only = top[0];
  const inlineForm =
    bareAtTop && top.length === 1 && only?.kind === "text" && only.tag === "p" && !only.align;
  const kept = inlineForm ? writeInlines(only.inlines) : top.map(writeBlock).join("");
  return { kept, lost: TEXT_LOSSES.filter((loss) => lost.has(loss)) };
}

/** Whether two contents are the same to the editor: it reads both as one text. */
export function sameText(a: string, b: string): boolean {
  return a === b || readText(a).kept === readText(b).kept;
}

/** What the editor says when it opens a Text it can't show whole. */
export const TEXT_NOT_KEPT = "Some formatting from elsewhere couldn't be kept";

/** `lost` in a manager's words: "a picture and a table". */
export function textLossWords(lost: readonly TextLoss[]): string {
  return joinWords(lost.map((loss) => LOSS_WORDS[loss]));
}

/**
 * What a caller is told when it stores a Text's content the editor can't show whole
 * (`text_not_editable`), or undefined when the editor shows all of it.
 */
export function textWarning(value: string): string | undefined {
  const { lost } = readText(value);
  if (lost.length === 0) return undefined;
  return `This Text holds what the editor can't show: ${joinWords(lost.map((loss) => LOSS_CODE_WORDS[loss]))}. It is sent as written, but a person who edits this Text in the editor loses that. The editor shows paragraphs, headings (h1 to h3), lists, line breaks, links, bold, italic, underline, strikethrough, a colour (<span style="color: #rrggbb">), a size (<span style="font-size: 28px">, ${String(MIN_TEXT_SIZE)} to ${String(MAX_TEXT_SIZE)} whole pixels), an alignment (text-align on a paragraph or heading) and {{ variables }}.`;
}

function joinWords(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)!}`;
}

function readAttributes(raw: string, restore: (text: string) => string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const [, name, double, single, bare] of raw.matchAll(ATTRIBUTE)) {
    const key = name!.toLowerCase();
    if (attributes.has(key)) continue;
    attributes.set(key, restore(decodeAttribute(double ?? single ?? bare ?? "")));
  }
  return attributes;
}

function decodeAttribute(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&#34;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

/** A style's declarations, by property; one with Liquid in it is left out, and said. */
function readStyle(style: string | undefined, lost: Set<TextLoss>): Map<string, string> {
  const declarations = new Map<string, string>();
  for (const declaration of (style ?? "").split(";")) {
    const colon = declaration.indexOf(":");
    if (colon === -1) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim();
    if (property === "" || value === "") continue;
    if (/\{[{%]/.test(value)) {
      lost.add("styles");
      continue;
    }
    declarations.set(property, value);
  }
  return declarations;
}

/** A block's alignment from its style, taken out of `style`. */
function alignOf(style: Map<string, string>, lost: Set<TextLoss>): Align | undefined {
  const align = style.get("text-align")?.toLowerCase();
  if (align === undefined) return undefined;
  style.delete("text-align");
  if (align === "left" || align === "center" || align === "right") return align;
  lost.add("styles");
  return undefined;
}

/**
 * The marks a style gives its words (a colour, a size, bold, italic, underline), taken out of
 * `style`.
 */
function styleMarks(style: Map<string, string>, marks: Marks): void {
  const colour = style.get("color");
  if (colour !== undefined && /^[#\w(),.%\s-]+$/.test(colour)) {
    marks.color = canonicalColour(colour);
    style.delete("color");
  }
  const size = textSize(style.get("font-size"));
  if (size !== undefined) {
    marks.size = `${String(size)}px`;
    style.delete("font-size");
  }
  const weight = style.get("font-weight")?.toLowerCase();
  if (weight === "bold" || weight === "bolder" || Number(weight) >= 600) {
    marks.bold = true;
    style.delete("font-weight");
  }
  if (style.get("font-style")?.toLowerCase() === "italic") {
    marks.italic = true;
    style.delete("font-style");
  }
  for (const property of ["text-decoration", "text-decoration-line"]) {
    const decoration = style.get(property)?.toLowerCase();
    if (decoration === undefined) continue;
    const lines = decoration.split(/\s+/);
    if (lines.every((line) => line === "underline" || line === "line-through")) {
      if (lines.includes("underline")) marks.underline = true;
      if (lines.includes("line-through")) marks.strike = true;
      style.delete(property);
    }
  }
}

/**
 * A colour in one form however it was written, since a browser hands back `#363636` as
 * `rgb(54, 54, 54)`: hex and `rgb()` as six-digit hex in small letters, `rgba()` spaced the one
 * way, anything else (a name) trimmed and in small letters.
 */
function canonicalColour(colour: string): string {
  const text = colour.trim().toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
  if (short) return `#${short[1]!.repeat(2)}${short[2]!.repeat(2)}${short[3]!.repeat(2)}`;
  if (/^#[0-9a-f]{6}$/.test(text)) return text;
  const rgb =
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([\d.]+%?)\s*)?\)$/.exec(text);
  if (!rgb) return text;
  const [red, green, blue] = [rgb[1], rgb[2], rgb[3]].map((part) => Math.min(255, Number(part)));
  const alpha = rgb[4];
  if (alpha === undefined || alpha === "1" || alpha === "100%") {
    return `#${[red!, green!, blue!].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
  }
  return `rgba(${String(red)}, ${String(green)}, ${String(blue)}, ${alpha})`;
}

/** The smallest and largest size words can have, in pixels: a Text's own limits. */
export const MIN_TEXT_SIZE = 8;
export const MAX_TEXT_SIZE = 72;

/**
 * A CSS `font-size` as the editor keeps it (docs/adr/0101): whole pixels from `MIN_TEXT_SIZE` to
 * `MAX_TEXT_SIZE`, or undefined for any other (an `em`, a `pt`, a fraction, a name).
 */
export function textSize(value: string | undefined): number | undefined {
  const pixels = /^\s*(\d{1,3})px\s*$/i.exec(value ?? "")?.[1];
  if (pixels === undefined) return undefined;
  const size = Number(pixels);
  return size >= MIN_TEXT_SIZE && size <= MAX_TEXT_SIZE ? size : undefined;
}

/** Whatever is still in `style` is something the editor can't keep. */
function leftover(style: Map<string, string>, lost: Set<TextLoss>): void {
  if (style.size > 0) lost.add("styles");
}

/** Spaces that don't show: at a block's start and end, and around a line break. */
function trimInlines(inlines: Inline[]): void {
  // One space where several texts met with spaces on both sides.
  for (let at = 0; at < inlines.length; at++) {
    const item = inlines[at]!;
    if (item.kind !== "text") continue;
    const before = inlines[at - 1];
    const startsLine = before === undefined || before.kind === "br";
    const afterSpace = before?.kind === "text" && before.text.endsWith(" ");
    if ((startsLine || afterSpace) && item.text.startsWith(" ")) item.text = item.text.slice(1);
  }
  for (let at = inlines.length - 1; at >= 0; at--) {
    const item = inlines[at]!;
    if (item.kind !== "text") continue;
    const after = inlines[at + 1];
    if (after === undefined || after.kind === "br") {
      if (item.text.endsWith(" ")) item.text = item.text.slice(0, -1);
    }
    if (item.text === "") inlines.splice(at, 1);
  }
}

/** The marks in the order they're written, outermost first. */
const MARK_ORDER = ["link", "color", "size", "underline", "bold", "italic", "strike"] as const;
type MarkName = (typeof MARK_ORDER)[number];

function marksOf(item: Inline | undefined): [MarkName, string][] {
  if (!item || item.kind === "br") return [];
  const marks: [MarkName, string][] = [];
  for (const name of MARK_ORDER) {
    const value = item.marks[name];
    if (value !== undefined && value !== false) marks.push([name, String(value)]);
  }
  return marks;
}

function sharedMarks(a: [MarkName, string][], b: [MarkName, string][]): [MarkName, string][] {
  let at = 0;
  while (at < a.length && at < b.length && a[at]![0] === b[at]![0] && a[at]![1] === b[at]![1]) at++;
  return a.slice(0, at);
}

function writeInlines(inlines: readonly Inline[]): string {
  let out = "";
  let open: [MarkName, string][] = [];
  const to = (wanted: [MarkName, string][]) => {
    const kept = sharedMarks(open, wanted).length;
    for (const [name] of open.slice(kept).toReversed()) out += closeMark(name);
    for (const [name, value] of wanted.slice(kept)) out += openMark(name, value);
    open = wanted;
  };
  for (const [at, item] of inlines.entries()) {
    if (item.kind === "br") {
      // A line break inside a link or a bold run stays inside it.
      let before = at - 1;
      while (before >= 0 && inlines[before]!.kind === "br") before--;
      let after = at + 1;
      while (after < inlines.length && inlines[after]!.kind === "br") after++;
      to(sharedMarks(sharedMarks(open, marksOf(inlines[before])), marksOf(inlines[after])));
      out += "<br>";
      continue;
    }
    to(marksOf(item));
    out += item.kind === "liquid" ? item.source : escapeText(item.text);
  }
  to([]);
  return out;
}

function openMark(name: MarkName, value: string): string {
  if (name === "link") return `<a href="${escapeAttribute(value)}">`;
  if (name === "color") return `<span style="color: ${escapeAttribute(value)}">`;
  if (name === "size") return `<span style="font-size: ${escapeAttribute(value)}">`;
  return `<${MARK_TAG[name]}>`;
}

function closeMark(name: MarkName): string {
  if (name === "link") return "</a>";
  if (name === "color" || name === "size") return "</span>";
  return `</${MARK_TAG[name]}>`;
}

const MARK_TAG = { underline: "u", bold: "strong", italic: "em", strike: "s" } as const;

function writeBlock(block: Block): string {
  if (block.kind === "text") {
    const style = block.align ? ` style="text-align: ${block.align}"` : "";
    return `<${block.tag}${style}>${writeInlines(block.inlines)}</${block.tag}>`;
  }
  const start = block.start === undefined ? "" : ` start="${String(block.start)}"`;
  const items = block.items.map((item) => {
    const only = item[0];
    // An item of one plain paragraph is written as its words.
    const plain = item.length === 1 && only?.kind === "text" && only.tag === "p" && !only.align;
    return `<li>${plain ? writeInlines(only.inlines) : item.map(writeBlock).join("")}</li>`;
  });
  return `<${block.tag}${start}>${items.join("")}</${block.tag}>`;
}

function escapeText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll(" ", "&nbsp;");
}

function escapeAttribute(text: string): string {
  // Liquid in a link is kept as written: it's read before any HTML is.
  return text
    .split(/(\{\{[\s\S]*?\}\})/)
    .map((part, at) =>
      at % 2 === 1 ? part : part.replaceAll("&", "&amp;").replaceAll('"', "&quot;"),
    )
    .join("");
}
