/**
 * A Liquid output that prints one field, through filters or not: `{{ firstName }}`,
 * `{{ workspace.name | upcase }}`, `{{ pickedUpAt | format_date: "long" }}`. The editor shows each
 * as a chip for its field (docs/adr/0111), says its filters in words, shows its example as the
 * email prints it, and writes it back as it was written, its filters included. Nothing here
 * runs Liquid: `packages/render` does, and the few filters shown here mirror its own.
 */

/** A filter as written: its name and its arguments, as the Liquid has them (`"long"`). */
export interface OutputFilter {
  name: string;
  args: string;
}

export interface FieldOutput {
  /** The field it prints: `pickedUpAt`, `workspace.name`. */
  path: string;
  filters: OutputFilter[];
}

/**
 * The date styles a date field can be shown in, as `format_date` names them, and what each asks
 * `Intl.DateTimeFormat` for: the same as `DATE_FORMATS` in packages/render/src/filters.ts.
 */
export const DATE_STYLES = ["long", "medium", "short", "full"] as const;
export type DateStyle = (typeof DATE_STYLES)[number];
const DATE_STYLE_FORMATS: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  long: { dateStyle: "long" },
  medium: { dateStyle: "medium" },
  short: { dateStyle: "short" },
  full: { dateStyle: "full" },
};

/** The style a date field goes in with: "November 14, 2026". */
export const DEFAULT_DATE_STYLE: DateStyle = "long";

/** Filters that show a date: a date field's style replaces them, another field drops them. */
const DATE_FILTERS = new Set(["format_date", "date"]);

/** What a filter does, in words, for a chip's tooltip and its menu. */
const FILTER_WORDS: Readonly<Record<string, string>> = {
  upcase: "in capitals",
  downcase: "in small letters",
  capitalize: "with a capital first letter",
  format_date: "as a date",
  date: "as a date",
  format_currency: "as an amount",
  default: "or another value when empty",
};

const PATH = /^[A-Za-z_][\w.]*$/;
const FILTER = /^([A-Za-z_]\w*)(?:\s*:\s*([\s\S]*))?$/;

/** `text` split at each `separator` that isn't inside quotes. */
function splitOutsideQuotes(text: string, separator: string): string[] {
  const parts: string[] = [];
  let quote: string | undefined;
  let start = 0;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (quote) {
      if (char === quote) quote = undefined;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === separator) {
      parts.push(text.slice(start, at));
      start = at + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** The field `source` prints and its filters, or undefined for Liquid that isn't one field's. */
export function fieldOutput(source: string): FieldOutput | undefined {
  const inner = /^\{\{-?([\s\S]*?)-?\}\}$/.exec(source)?.[1];
  if (inner === undefined) return undefined;
  const [first = "", ...rest] = splitOutsideQuotes(inner, "|");
  const path = first.trim();
  if (!PATH.test(path)) return undefined;
  const filters: OutputFilter[] = [];
  for (const part of rest) {
    const match = FILTER.exec(part.trim());
    if (!match) return undefined;
    filters.push({ name: match[1]!, args: (match[2] ?? "").trim() });
  }
  return { path, filters };
}

/** The Liquid for `output`: `{{ pickedUpAt | format_date: "long" }}`. */
export function outputSource({ path, filters }: FieldOutput): string {
  const piped = filters.map(({ name, args }) => (args ? ` | ${name}: ${args}` : ` | ${name}`));
  return `{{ ${path}${piped.join("")} }}`;
}

/** A quoted Liquid string's text (`"long"` → long), or undefined for anything else. */
function quoted(arg: string | undefined): string | undefined {
  return /^\s*(["'])([^"']*)\1\s*$/.exec(arg ?? "")?.[2];
}

/**
 * How `output` shows its date: a `format_date` style (`medium` when it names none), "sent" with no
 * date filter (as the app sends it), or undefined for a date filter the menu doesn't offer
 * (`date: "%b %d"`).
 */
export function dateStyleOf(output: FieldOutput): DateStyle | "sent" | undefined {
  const filter = output.filters.find(({ name }) => DATE_FILTERS.has(name));
  if (!filter) return "sent";
  if (filter.name !== "format_date") return undefined;
  if (filter.args === "") return "medium";
  const style = quoted(splitOutsideQuotes(filter.args, ",")[0]);
  return DATE_STYLES.find((each) => each === style);
}

/**
 * `output` shown in `style`: its date filter's style changed (a time zone it names stays), or
 * `format_date` put first where it had none; "sent" takes its date filters away.
 */
export function withDateStyle(output: FieldOutput, style: DateStyle | "sent"): FieldOutput {
  const others = output.filters.filter(({ name }) => !DATE_FILTERS.has(name));
  if (style === "sent") return { ...output, filters: others };
  const at = output.filters.findIndex(({ name }) => name === "format_date");
  const zone = at === -1 ? [] : splitOutsideQuotes(output.filters[at]!.args, ",").slice(1);
  const filter = { name: "format_date", args: [`"${style}"`, ...zone].join(",") };
  if (at === -1) return { ...output, filters: [filter, ...others] };
  return {
    ...output,
    filters: output.filters
      .map((each, index) => (index === at ? filter : each))
      .filter(({ name }) => name !== "date"),
  };
}

/** How a field goes in: a date field as a date people read, any other as it is. */
export function insertedOutput(path: string, isDate: boolean): FieldOutput {
  const plain = { path, filters: [] };
  return isDate ? withDateStyle(plain, DEFAULT_DATE_STYLE) : plain;
}

/**
 * `output` with `path`'s field in its place: its filters stay, but a date's go unless the new
 * field is a date too, and a date field gets the date style it would go in with.
 */
export function withField(output: FieldOutput, path: string, isDate: boolean): FieldOutput {
  const moved = { ...output, path };
  if (!isDate) return withDateStyle(moved, "sent");
  return dateStyleOf(moved) === "sent" ? withDateStyle(moved, DEFAULT_DATE_STYLE) : moved;
}

/** What `filters` do, in words ("in capitals", "as a date"), or undefined for none. */
export function filterWords(filters: readonly OutputFilter[]): string | undefined {
  if (filters.length === 0) return undefined;
  const words = filters.map(({ name }) => FILTER_WORDS[name] ?? `with ${name}`);
  return [...new Set(words)].join(", ");
}

/** A date with no time is a calendar date: shown as written, in UTC, as the render does. */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** `value` as a date in `style`, or undefined when it isn't a date. */
export function formatDate(value: string, style: DateStyle, timeZone = "UTC"): string | undefined {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  const zone = DATE_ONLY.test(value) ? "UTC" : timeZone;
  try {
    return new Intl.DateTimeFormat("en-US", {
      ...DATE_STYLE_FORMATS[style],
      timeZone: zone,
    }).format(date);
  } catch {
    return undefined;
  }
}

/**
 * An example as the email prints it through `filters`, for the chip: the dates and the case
 * filters applied, as the render applies them (the Brand's `timeZone` for a time, UTC for a
 * calendar date). Filters this doesn't know leave it as it was.
 */
export function shownThrough(
  sample: string,
  filters: readonly OutputFilter[],
  timeZone?: string,
): string {
  let value = sample;
  for (const { name, args } of filters) {
    if (name === "upcase") value = value.toUpperCase();
    else if (name === "downcase") value = value.toLowerCase();
    else if (name === "capitalize") {
      value = value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
    } else if (name === "format_date") {
      const [style, zone] = splitOutsideQuotes(args, ",").map(quoted);
      const known = args === "" ? "medium" : DATE_STYLES.find((each) => each === style);
      if (known) value = formatDate(value, known, zone ?? timeZone) ?? value;
    }
  }
  return value;
}
