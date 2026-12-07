import {
  DEFAULT_LOCALE,
  elementOfSlot,
  elementSlotOf,
  walkElements,
  type BodyDesign,
  type DiffValue,
  type Element,
  type VersionDiff,
} from "@livery/contract";
import { plainText } from "../designer/model.ts";
import { variableName } from "@/components/variable-picker";

/**
 * One edit a person made to a designed body, as they'd say it: 'Added a button "Explore the
 * hotel"', 'Added "We can't wait to host you!" to the main text', "Made text bold".
 */
export interface DesignEdit {
  what: string;
  /** For a text change: the text before and after (HTML), to show. */
  value?: DiffValue;
  /**
   * For a change of formatting only: the words it made (or stopped being) bold, italic,
   * underlined or a link, to highlight, as indexes of `value`'s side's non-space characters.
   */
  highlight?: Highlight;
  /** The Element it's about, as the tooltip (for whoever matches it to the API). */
  id?: string;
  /** A whole design new to the email, with nothing live to compare it with: its Elements. */
  elements?: string[];
}

/** A Body design path's edits, and the Element Slot paths that read as part of them. */
export interface DesignChange {
  edits: DesignEdit[];
  /** Element Slot paths these edits say (a new Element's text): not changes of their own. */
  folded: string[];
  /** The design is new, over the text body it replaces (a switch to the designer). */
  switched: boolean;
}

/** A Body design's draft path: `templates/{key}/body-design`. */
const DESIGN_PATH = /^templates\/([^/]+)\/body-design$/;

/**
 * What each added or changed Body design in `diff` changes in what recipients see. A design new
 * to the email (the designer's first edit stores it, with the text body copied into one text
 * Element) is compared with that text body as live: only the Elements whose content differs are
 * edits, so a design that reads exactly as the live text has none. A changed design lists the
 * Elements added, removed, moved and restyled, a new Element's text folded into its addition.
 */
export function designChanges(diff: VersionDiff): Map<string, DesignChange> {
  const changes = new Map<string, DesignChange>();
  const all = [...diff.added, ...diff.changed, ...diff.removed];
  for (const path of [...diff.added, ...diff.changed]) {
    const key = DESIGN_PATH.exec(path)?.[1];
    if (key === undefined) continue;
    const value = diff.values[path];
    const after = parse(value?.after ?? null);
    if (!after) continue;
    const before = parse(value?.before ?? null);
    const slotPath = (slot: string, locale = DEFAULT_LOCALE) =>
      `templates/${key}/slots/${slot}/${locale}`;
    /** The Element Slot paths in the diff that hold `ids`' text, in any language. */
    const slotsOf = (ids: ReadonlySet<string>) =>
      all.filter((other) => {
        const match = new RegExp(`^templates/${escape(key)}/slots/([^/]+)/[^/]+$`).exec(other);
        const id = match?.[1] ? elementOfSlot(match[1]) : undefined;
        return id !== undefined && ids.has(id);
      });
    /** An Element's en-US text now: its Element Slot's value, else what the diff names it by. */
    const textOf = (element: Element, side: "before" | "after" = "after"): string | undefined => {
      const slot = elementSlotOf(element);
      if (!slot) return undefined;
      const own = diff.values[slotPath(slot)];
      if (own) return own[side] ?? undefined;
      return diff.elements?.[element.id]?.text;
    };

    if (!before && diff.classicBody?.[path] === undefined) {
      // New, over nothing live to compare with (the first publish, a Version from before Livery
      // kept the text): one change, its Elements listed.
      const elements = flat(after);
      changes.set(path, {
        edits: [
          {
            what: "The email's design",
            elements: elements.map((element) => element.id),
          },
        ],
        folded: slotsOf(new Set(elements.map((element) => element.id))),
        switched: false,
      });
      continue;
    }
    if (!before) {
      // A switch to the designer: the live text body is one text Element; compare with that.
      const live = diff.classicBody?.[path];
      const elements = flat(after);
      // The body's text: a text Element, or an html one for a body that was more than paragraphs.
      const main = elements.find((element) => element.type === "text" || element.type === "html");
      const edits: DesignEdit[] = [];
      for (const element of elements) {
        if (element === main) {
          // Without the live text (a Version published before Livery kept it), the main text
          // reads as the copy it started as.
          const now = textOf(element);
          const edit = live === undefined || now === undefined ? undefined : textEdit(live, now);
          if (edit) edits.push({ ...edit, id: element.id });
          continue;
        }
        edits.push({ what: added(element, textOf(element)), id: element.id });
      }
      changes.set(path, {
        edits,
        folded: slotsOf(new Set(elements.map((element) => element.id))),
        switched: true,
      });
      continue;
    }

    const design = diff.designs?.find((d) => d.path === path);
    if (!design) continue;
    const byId = new Map<string, Element>();
    for (const side of [before, after]) {
      walkElements(side.elements, (element) => {
        byId.set(element.id, element);
      });
    }
    const name = (id: string, side: "before" | "after" = "after") => {
      const element = byId.get(id);
      return element ? named(element, textOf(element, side)) : "a block";
    };
    const edits: DesignEdit[] = [
      ...design.added.map((id) => {
        const element = byId.get(id);
        return { what: element ? added(element, textOf(element)) : "Added a block", id };
      }),
      ...design.removed.map((id) => ({ what: `Removed ${name(id, "before")}`, id })),
      ...design.moved.map((id) => ({ what: `Moved ${name(id)}`, id })),
      ...design.changed.map((id) => ({ what: `Changed the look of ${name(id)}`, id })),
    ];
    changes.set(path, {
      edits,
      folded: slotsOf(new Set([...design.added, ...design.removed])),
      switched: false,
    });
  }
  return changes;
}

function parse(value: string | null): BodyDesign | null {
  if (value === null) return null;
  try {
    return JSON.parse(value) as BodyDesign;
  } catch {
    return null;
  }
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Every Element of a design, containers before what they hold, in design order. */
function flat(design: BodyDesign): Element[] {
  const elements: Element[] = [];
  walkElements(design.elements, (element) => {
    elements.push(element);
  });
  return elements;
}

/** A text's words as the editor shows them: variables by their names ("Hi First name"). */
export function wordsOf(html: string): string {
  return plainText(
    html.replace(/\{\{-?\s*([A-Za-z_][\w.]*)[^}]*\}\}/g, (_, path: string) => variableName(path)),
  ).replace(/\s+/g, " ");
}

/** The open Workspace's saved sections' names, by ID, as they last loaded. */
let sectionNames: ReadonlyMap<string, string> = new Map();

/** Remembers the saved sections' names (set as they load), for 'Added section "Footer"'. */
export function setSectionNames(sections: readonly { id: string; name: string }[]): void {
  sectionNames = new Map(sections.map(({ id, name }) => [id, name]));
}

/** At most 50 characters, with "…" when cut. */
function short(text: string): string {
  return text.length > 50 ? `${text.slice(0, 49)}…` : text;
}

/** "a button "Explore the hotel"", "an image", "text "Hi First name…"". */
function named(element: Element, text: string | undefined): string {
  const words = text ? short(wordsOf(text)) : "";
  switch (element.type) {
    case "logo":
      return "the logo";
    case "html":
      return "an HTML block";
    case "text":
      return words ? `the text "${words}"` : "a text block";
    case "button":
      return words ? `the button "${words}"` : "a button";
    case "image":
      return "an image";
    case "divider":
      return "a divider";
    case "spacer":
      return "a spacer";
    case "social":
      return "the social icons";
    case "section":
      return "a box";
    case "columns":
      return "the columns";
    case "repeat":
      return "a repeat block";
    case "synced": {
      const name = sectionNames.get(element.sectionId);
      return name ? `section "${name}"` : "a saved section";
    }
    case "conditional":
      break;
  }
  return "a conditional block";
}

/** "Added a button "Explore the hotel"", "Added an image". */
function added(element: Element, text: string | undefined): string {
  const words = text ? short(wordsOf(text)) : "";
  switch (element.type) {
    case "text":
      return words ? `Added text "${words}"` : "Added a text block";
    case "button":
      return words ? `Added a button "${words}"` : "Added a button";
    default:
      return `Added ${named(element, text)}`;
  }
}

/** The formatting a change of only that can make or take away. */
type Formatting = "bold" | "italic" | "underline" | "link";
const FORMATTINGS: readonly Formatting[] = ["bold", "italic", "underline", "link"];

/** Words to highlight on one side of a text change: its non-space characters, by index. */
export interface Highlight {
  side: "before" | "after";
  chars: ReadonlySet<number>;
  /** What happened to them, beside that side: "made bold", "bold removed". */
  label?: string;
}

/** The tags each formatting is written with. */
const FORMAT_TAGS: Record<Formatting, ReadonlySet<string>> = {
  bold: new Set(["STRONG", "B"]),
  italic: new Set(["EM", "I"]),
  underline: new Set(["U"]),
  link: new Set(["A"]),
};

/** One character of a text, its formatting, and its index among the non-space ones (-1 for a space). */
interface FormattedChar {
  char: string;
  at: number;
  formats: ReadonlySet<Formatting>;
}

/** A text's characters with their formatting, in order, as `RichValue` walks them. */
export function formattedChars(html: string): FormattedChar[] {
  const body = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html").body;
  const chars: FormattedChar[] = [];
  let at = 0;
  const walk = (node: Node, formats: ReadonlySet<Formatting>) => {
    if (node.nodeType === Node.TEXT_NODE) {
      for (const char of node.textContent ?? "") {
        const space = /\s/.test(char);
        chars.push({ char, at: space ? -1 : at, formats });
        if (!space) at++;
      }
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    // A block or a line break between words is a space between them.
    if (/^(P|DIV|H\d|LI|BR)$/.test(node.tagName)) chars.push({ char: " ", at: -1, formats });
    const inner = new Set(formats);
    for (const format of FORMATTINGS) if (FORMAT_TAGS[format].has(node.tagName)) inner.add(format);
    for (const child of node.childNodes) walk(child, inner);
  };
  walk(body, new Set());
  return chars;
}

/**
 * The words a change of formatting only gave `format` (or took it from): their non-space
 * characters on the side that has it, and their text, run by run. Undefined when the two texts'
 * words don't line up.
 */
function formatted(
  before: FormattedChar[],
  after: FormattedChar[],
  format: Formatting,
  side: "before" | "after",
): { chars: Set<number>; runs: string[] } | undefined {
  const [from, to] = side === "after" ? [before, after] : [after, before];
  const others = from.filter((char) => char.at !== -1);
  const ones = to.filter((char) => char.at !== -1);
  if (others.length !== ones.length) return undefined;
  const chars = new Set<number>();
  for (const char of ones) {
    if (char.formats.has(format) && !others[char.at]!.formats.has(format)) chars.add(char.at);
  }
  // Each run of them, spaces kept between their words.
  const runs: string[] = [];
  let run = "";
  let pending = "";
  for (const char of to) {
    if (char.at === -1) {
      if (run) pending += char.char;
      continue;
    }
    if (chars.has(char.at)) {
      run += pending + char.char;
      pending = "";
    } else if (run) {
      runs.push(run);
      run = "";
      pending = "";
    }
  }
  if (run) runs.push(run);
  return chars.size > 0 ? { chars, runs } : undefined;
}

/** A few words, cut at a word with "…" past 20 characters: "Sign in to see your…". */
function few(text: string): string {
  const words = wordsOf(text.replace(/[<>]/g, "")).trim();
  if (words.length <= 20) return words;
  const cut = words.slice(0, 20);
  const space = cut.lastIndexOf(" ");
  return `${(space > 6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** What a change of formatting only did, in words: 'Made "Sign in…" bold', 'Removed the link from "here"'. */
const FORMAT_WORDS: Record<
  Formatting,
  {
    made: (words: string) => string;
    unmade: (words: string) => string;
    /** Beside the words, on their side: "made bold", "bold removed". */
    label: { made: string; unmade: string };
  }
> = {
  bold: {
    made: (w) => `Made ${w} bold`,
    unmade: (w) => `Removed bold from ${w}`,
    label: { made: "made bold", unmade: "bold removed" },
  },
  italic: {
    made: (w) => `Made ${w} italic`,
    unmade: (w) => `Removed italics from ${w}`,
    label: { made: "made italic", unmade: "italics removed" },
  },
  underline: {
    made: (w) => `Underlined ${w}`,
    unmade: (w) => `Removed the underline from ${w}`,
    label: { made: "underlined", unmade: "underline removed" },
  },
  link: {
    made: (w) => `Linked ${w}`,
    unmade: (w) => `Removed the link from ${w}`,
    label: { made: "linked", unmade: "link removed" },
  },
};

/** The words a change of formatting only changed, quoted: '"Sign in…"', '"Book" and 2 more'. */
function quoted(runs: readonly string[]): string {
  const first = `"${few(runs[0] ?? "")}"`;
  return runs.length > 1 ? `${first} and ${String(runs.length - 1)} more` : first;
}

/** How many of each formatting tag a text has. */
function tags(html: string): Record<string, number> {
  const count = (pattern: RegExp) => (html.match(pattern) ?? []).length;
  return {
    bold: count(/<(strong|b)[\s>]/gi),
    italic: count(/<(em|i)[\s>]/gi),
    underline: count(/<u[\s>]/gi),
    link: count(/<a[\s>]/gi),
  };
}

/**
 * A text edit in words, against the text before: 'Added "…" to the main text', 'Removed "…" from
 * the main text', "Made text bold", "Changed the main text" (with both, to show). None when the
 * two read and look the same.
 */
export function textEdit(
  before: string,
  after: string,
  where = "the main text",
): Omit<DesignEdit, "id"> | undefined {
  if (before === after) return undefined;
  const was = wordsOf(before);
  const now = wordsOf(after);
  const value = { before, after };
  if (was === now) {
    // Which words it made bold (or italic, underlined, a link), or stopped being: said, and
    // highlighted where they are.
    const [beforeChars, afterChars] = [formattedChars(before), formattedChars(after)];
    for (const format of FORMATTINGS) {
      for (const side of ["after", "before"] as const) {
        const changed = formatted(beforeChars, afterChars, format, side);
        if (!changed) continue;
        const words = quoted(changed.runs);
        return {
          what:
            side === "after"
              ? FORMAT_WORDS[format].made(words)
              : FORMAT_WORDS[format].unmade(words),
          value,
          highlight: {
            side,
            chars: changed.chars,
            label: FORMAT_WORDS[format].label[side === "after" ? "made" : "unmade"],
          },
        };
      }
    }
    const [b, a] = [tags(before), tags(after)];
    if (a.bold! > b.bold!) return { what: `Made text bold in ${where}`, value };
    if (a.bold! < b.bold!) return { what: `Removed bold from ${where}`, value };
    if (a.italic! > b.italic!) return { what: `Made text italic in ${where}`, value };
    if (a.italic! < b.italic!) return { what: `Removed italics from ${where}`, value };
    if (a.underline! > b.underline!) return { what: `Underlined text in ${where}`, value };
    if (a.link! > b.link!) return { what: `Added a link to ${where}`, value };
    if (a.link! < b.link!) return { what: `Removed a link from ${where}`, value };
    // Only the markup differs (a paragraph split, a space): nothing a reader would notice.
    if (plainText(before) === plainText(after)) return undefined;
    return { what: `Changed the formatting of ${where}`, value };
  }
  if (now.startsWith(was) && was)
    return { what: `Added "${short(now.slice(was.length).trim())}" to ${where}`, value };
  if (now.endsWith(was) && was)
    return { what: `Added "${short(now.slice(0, -was.length).trim())}" to ${where}`, value };
  if (was.startsWith(now) && now)
    return { what: `Removed "${short(was.slice(now.length).trim())}" from ${where}`, value };
  if (was.endsWith(now) && now)
    return { what: `Removed "${short(was.slice(0, -now.length).trim())}" from ${where}`, value };
  return { what: `Changed ${where}`, value };
}
