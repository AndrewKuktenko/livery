/**
 * Who a Send from the editor goes to, read from what a person typed or pasted (spec #50):
 *
 * - addresses, separated by commas, semicolons, spaces or new lines, mixed as they come: each
 *   one is a person. A person with their name, as mail apps write them, is one person too:
 *   `Ada Lovelace <ada@example.com>`, and `"Lovelace, Ada" <ada@example.com>`, whose quotes keep
 *   the comma in the name;
 * - a line with one address first and then that person's details, in the order the email lists
 *   them, after commas or just spaces (`ada@example.com Ada`). What follows is a detail unless
 *   every one of them is an address itself: `@ada` or `meet @ 5` is a detail, not a person;
 * - a spreadsheet's rows (CSV, or tab-separated as a spreadsheet copies them) under a header row
 *   naming the email column and each detail by its name or key, in any order. Only a header row
 *   makes columns of what was typed.
 *
 * Everything typed ends up in `rows`: as a person, or left out with why. Nothing vanishes.
 */
import { MAX_RECIPIENTS, RecipientAddress } from "@livery/contract";
import type { Detail } from "./details.ts";

export interface Recipient {
  /** The line it was on, from 1. */
  line: number;
  to: string;
  /** The person's name, when it was written with the address (`Ada Lovelace <ada@…>`). */
  name?: string;
  /** Each detail's value as typed, by its key; empty when it wasn't given. */
  values: Record<string, string>;
  /** Why this one won't be sent, if it won't. */
  problem?: string;
}

export interface Recipients {
  rows: Recipient[];
  /** The ones that will be sent to, with each detail as the email takes it. */
  ready: { to: string; data: Record<string, unknown> }[];
  /** Header columns that are neither the email column nor a detail: left out. */
  ignored: string[];
  /** Why none can be sent, whatever the rows say. */
  problem?: string;
}

/** What a header may call the column of addresses. */
const ADDRESS_COLUMNS = new Set(["email", "emailaddress", "e-mail", "mail", "to", "recipient"]);

/** A header or detail name, compared without case, spaces or underscores. */
function simplified(name: string): string {
  return name.toLowerCase().replaceAll(/[\s_]+/g, "");
}

/** The address in `Ada Lovelace <ada@example.com>`, or the text itself. */
function addressIn(cell: string): string {
  const angled = /<([^<>]+)>/.exec(cell);
  return (angled ? angled[1]! : cell).trim().replace(/^mailto:/i, "");
}

/** The name in `Ada Lovelace <ada@example.com>` or `"Lovelace, Ada" <ada@example.com>`. */
function nameIn(cell: string): string | undefined {
  const angled = /^([^<>]*)<[^<>]+>/.exec(cell);
  const name = angled?.[1]
    ?.trim()
    .replace(/^"(.*)"$/, "$1")
    .replaceAll('""', '"')
    .trim();
  return name ? name : undefined;
}

/** Whether what was typed is one person: an address, with or without their name. */
function isPerson(token: string): boolean {
  return isAddress(addressIn(token));
}

function isAddress(text: string): boolean {
  return RecipientAddress.safeParse(text).success;
}

/** The separator of `line`: a tab when a spreadsheet was copied, else semicolons or commas. */
function separatorOf(line: string): string {
  if (line.includes("\t")) return "\t";
  const semicolons = line.split(";").length;
  return semicolons > line.split(",").length ? ";" : ",";
}

/** Splits CSV text into rows of cells: quoted cells may hold the separator, quotes and lines. */
export function csvRows(text: string, separator: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (char === separator) {
      row.push(cell.trim());
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  row.push(cell.trim());
  rows.push(row);
  return rows;
}

/** `line` cut at its commas, semicolons and tabs, except the ones inside double quotes. */
function piecesOf(line: string): string[] {
  const pieces: string[] = [];
  let piece = "";
  let quoted = false;
  for (const char of line) {
    if (char === '"') quoted = !quoted;
    if (!quoted && /[,;\t]/.test(char)) {
      pieces.push(piece);
      piece = "";
    } else piece += char;
  }
  pieces.push(piece);
  return pieces;
}

/**
 * Each thing typed on a line, split on commas, semicolons, tabs and spaces together. A person
 * with their name stays whole (`Ada Lovelace <ada@example.com>`, `"Lovelace, Ada" <ada@…>`);
 * what's typed after their `>` is split like the rest.
 */
function tokensOf(line: string): string[] {
  return piecesOf(line)
    .flatMap((piece) => {
      const named = /^(.*?<[^<>]+>)(.*)$/.exec(piece);
      return named ? [named[1]!, ...named[2]!.split(/\s+/)] : piece.split(/\s+/);
    })
    .map((token) => (token.includes("<") ? token.trim() : token.trim().replace(/^"|"$/g, "")))
    .filter((token) => token !== "");
}

/**
 * A line that is one person and then their details, as cells: the person, then a cell for each
 * detail. Cut at commas, semicolons or tabs where the line has them; a line with only spaces is
 * cut at its spaces, the last detail taking whatever words are left ("12 May").
 */
function detailCells(typed: string, tokens: readonly string[], details: number): string[] {
  const cells = csvRows(typed, separatorOf(typed))[0]!;
  if (cells.length > 1) return cells;
  const [person = "", ...rest] = tokens;
  return [person, ...rest.slice(0, details - 1), rest.slice(details - 1).join(" ")].filter(
    (cell, index) => index === 0 || cell !== "",
  );
}

/** A detail's value as the email takes it: a number for a Number, else the text. */
function valueOf(detail: Detail, text: string): unknown {
  if (detail.type === "number" && text !== "" && Number.isFinite(Number(text))) return Number(text);
  return text;
}

/** The problem with a value of `detail`, if it has one. */
function valueProblem(detail: Detail, text: string): string | undefined {
  if (text === "") return undefined;
  if (detail.type === "number" && !Number.isFinite(Number(text))) {
    return `${detail.name} should be a number.`;
  }
  return undefined;
}

/** The biggest file of people the Send dialog reads: far more than one send's people need. */
export const MAX_RECIPIENTS_FILE_BYTES = 1_000_000;

/** The most text the dialog reads: well beyond what `MAX_RECIPIENTS` people with details take. */
const MAX_RECIPIENTS_TEXT = 250_000;

/** Reads the people in `text`, for an email with `details`. */
export function readRecipients(text: string, details: readonly Detail[]): Recipients {
  if (text.length > MAX_RECIPIENTS_TEXT) {
    return {
      rows: [],
      ready: [],
      ignored: [],
      problem: `That's too much to read here. Send to up to ${String(MAX_RECIPIENTS)} people at a time: paste fewer rows.`,
    };
  }
  const nonEmpty = text.split(/\r?\n/).find((line) => line.trim() !== "");
  if (nonEmpty === undefined) return { rows: [], ready: [], ignored: [] };
  const lines = csvRows(text, separatorOf(nonEmpty))
    .map((cells, index) => ({ cells, line: index + 1 }))
    .filter(({ cells }) => cells.some((cell) => cell !== ""));

  let columns: (Detail | "address" | undefined)[];
  let body = lines;
  const ignored: string[] = [];
  // What was typed may hold no cell at all yet (an opening quote alone): then it names no columns.
  const first = lines[0]?.cells ?? [];
  const byName = new Map<string, Detail>();
  for (const detail of details) {
    byName.set(simplified(detail.name), detail);
    if (detail.key) byName.set(simplified(detail.key), detail);
  }
  const named = (cell: string) =>
    ADDRESS_COLUMNS.has(simplified(cell)) || byName.has(simplified(cell));

  if (
    first.length > 0 &&
    !first.some((cell) => cell.includes("@")) &&
    (first.length > 1 || named(first[0]!))
  ) {
    // A header row: it names the columns.
    columns = first.map((name) => {
      const simple = simplified(name);
      if (ADDRESS_COLUMNS.has(simple)) return "address";
      const detail = byName.get(simple);
      if (!detail && name !== "") ignored.push(name);
      return detail;
    });
    body = lines.slice(1);
    if (!columns.includes("address")) {
      return {
        rows: [],
        ready: [],
        ignored,
        problem: `The first line names the columns, and none of them is “Email”. Name the column of addresses Email.`,
      };
    }
  } else {
    // No header row: every address typed is a person, however they're separated. A line that is
    // one address and then other words is that person with their details, in the email's order.
    columns = ["address", ...details];
    body = text.split(/\r?\n/).flatMap((typed, index) => {
      const line = index + 1;
      if (typed.trim() === "") return [];
      const tokens = tokensOf(typed);
      // A person first, then something that isn't one: that's a detail of theirs, even with an
      // "@" in it. Only addresses all along are that many people.
      const withDetails =
        details.length > 0 &&
        tokens.length > 1 &&
        isPerson(tokens[0]!) &&
        !tokens.slice(1).every(isPerson);
      return withDetails
        ? [{ cells: detailCells(typed, tokens, details.length), line }]
        : tokens.map((token) => ({ cells: [token], line }));
    });
  }

  const seen = new Set<string>();
  const rows = body.map(({ cells, line }): Recipient => {
    let to = "";
    let name: string | undefined;
    const values: Record<string, string> = {};
    let problem: string | undefined;
    columns.forEach((column, index) => {
      const cell = cells[index] ?? "";
      if (column === "address") {
        to = addressIn(cell);
        name = nameIn(cell);
      } else if (column) {
        values[column.key] = cell;
        problem ??= valueProblem(column, cell);
      }
    });
    if (to === "") problem = "No email address";
    else if (!isAddress(to)) problem = "Not an email address";
    else if (seen.has(to.toLowerCase())) problem = "Listed twice: sent once";
    seen.add(to.toLowerCase());
    return { line, to, ...(name && { name }), values, ...(problem && { problem }) };
  });

  const ready = rows
    .filter((row) => !row.problem)
    .map((row) => ({
      to: row.to,
      data: Object.fromEntries(
        details
          .filter((detail) => (row.values[detail.key] ?? "") !== "")
          .map((detail) => [detail.key, valueOf(detail, row.values[detail.key]!)]),
      ),
    }));
  return {
    rows,
    ready,
    ignored,
    ...(ready.length > MAX_RECIPIENTS && {
      problem: `You can send to up to ${String(MAX_RECIPIENTS)} people at a time, and there are ${String(ready.length)} here. Send to the rest in another go.`,
    }),
  };
}

/** A spreadsheet to fill in: the header row, and one row of the email's examples. */
export function recipientsTemplate(details: readonly Detail[]): string {
  return [
    ["Email", ...details.map((detail) => detail.name)],
    ["ada@example.com", ...details.map((detail) => detail.example)],
  ]
    .map((row) => row.map(csvCell).join(","))
    .join("\n");
}

/** A CSV cell, quoted when it holds a comma, a quote or a line break. */
function csvCell(text: string): string {
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
