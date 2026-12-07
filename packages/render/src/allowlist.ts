import {
  defaultOptions,
  Hash,
  Liquid,
  TagToken,
  Tokenizer,
  TypeGuards,
  type TopLevelToken,
} from "liquidjs";
import { LIVERY_FILTERS, registerLiveryFilters } from "./filters.ts";

/** The longest Slot that can publish, in characters. Gmail clips a whole email at about 102 KB. */
export const MAX_SLOT_LENGTH = 20_000;

/** The longest Layout that can publish, in characters: the Layout draft's own cap. */
export const MAX_LAYOUT_LENGTH = 200_000;

/** The largest `limit:` a Slot's `for` loop may declare. */
export const MAX_LOOP_LIMIT = 100;

/**
 * The publish-time allowlist for Slot and Layout Liquid. Every Slot passes through publish, so
 * this runs on Livery's servers before Liquid a Workspace wrote can reach a customer's process. The
 * Layout's Liquid runs on Livery's servers at every preview and publish, and any member can edit
 * it, so it gets the same allowlist. The engine limits (engine.ts) are the second line. See
 * research/STACK.md section 3.10 and docs/adr/0007-slot-liquid-hardening.md.
 */
const ALLOWED_TAGS: ReadonlySet<string> = new Set([
  "if",
  "elsif",
  "else",
  "endif",
  "unless",
  "endunless",
  "for",
  "endfor",
  "case",
  "when",
  "endcase",
]);

/**
 * String, number and date filters that only shape a value, plus Livery's date and currency
 * filters (filters.ts). No filter here reads files or walks objects.
 */
const ALLOWED_FILTERS: ReadonlySet<string> = new Set([
  "default",
  "raw",
  "escape",
  "escape_once",
  "url_encode",
  "upcase",
  "downcase",
  "capitalize",
  "strip",
  "lstrip",
  "rstrip",
  "strip_html",
  "strip_newlines",
  "newline_to_br",
  "truncate",
  "truncatewords",
  "replace",
  "replace_first",
  "remove",
  "remove_first",
  "append",
  "prepend",
  "slice",
  "first",
  "last",
  "size",
  "join",
  "plus",
  "minus",
  "times",
  "divided_by",
  "modulo",
  "round",
  "ceil",
  "floor",
  "abs",
  "at_least",
  "at_most",
  "date",
  ...LIVERY_FILTERS,
]);

/**
 * Something that stops Liquid from publishing. `syntax` problems are Liquid that doesn't parse;
 * the rest use something outside the allowlist or are too long.
 */
export interface LiquidProblem {
  message: string;
  syntax: boolean;
}

/** Problems that stop a Slot's Liquid from publishing. Empty when the Slot is allowed. */
export function checkSlotLiquid(source: string): LiquidProblem[] {
  return checkLiquid(source, MAX_SLOT_LENGTH, "Slots");
}

/** Problems that stop the Layout's Liquid from publishing. Empty when the Layout is allowed. */
export function checkLayoutLiquid(source: string): LiquidProblem[] {
  return checkLiquid(source, MAX_LAYOUT_LENGTH, "The Layout");
}

/** The tags that open a block or branch, as a refusal lists them. */
const TAG_ADVICE = "if, elsif, else, unless, case, when and for (with a limit:)";

function checkLiquid(source: string, maxLength: number, who: string): LiquidProblem[] {
  if (source.length > maxLength) {
    return [
      {
        message: `${source.length} characters is over the ${maxLength}-character limit`,
        syntax: false,
      },
    ];
  }
  let tokens: TopLevelToken[];
  try {
    tokens = new Tokenizer(source, defaultOptions.operators).readTopLevelTokens(defaultOptions);
  } catch (error) {
    return [syntaxProblem(error)];
  }
  const problems: LiquidProblem[] = [];
  for (const token of tokens) {
    try {
      for (const problem of checkToken(token)) {
        if (problem.tag) {
          problems.push(refused(`${problem.tag} isn't allowed. ${who} can use ${TAG_ADVICE}.`));
        } else if (problem.filter) {
          problems.push(refused(filterRefusal(problem.filter, who)));
        } else {
          problems.push(refused(problem.message));
        }
      }
    } catch (error) {
      return [syntaxProblem(error)];
    }
  }
  if (problems.length > 0) return problems;
  // A full parse with only the allowed tags and filters registered: catches unclosed blocks
  // and filters in tag arguments (`{% case x | sort %}`), which the token scan above can't see.
  try {
    allowlistEngine.parse(source);
    return [];
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    const filter = /undefined filter: ([\w-]+)/.exec(text)?.[1];
    return [filter ? refused(filterRefusal(filter, who)) : syntaxProblem(error)];
  }
}

function refused(message: string): LiquidProblem {
  return { message, syntax: false };
}

function filterRefusal(filter: string, who: string): string {
  return `the "${filter}" filter isn't allowed. ${who} can use: ${[...ALLOWED_FILTERS].toSorted().join(", ")}.`;
}

function syntaxProblem(error: unknown): LiquidProblem {
  const text = error instanceof Error ? error.message : String(error);
  return { message: `Liquid syntax error: ${text}`, syntax: true };
}

/** A parse-only engine that knows nothing outside the allowlist. It never renders. */
const allowlistEngine = createAllowlistEngine();

function createAllowlistEngine(): Liquid {
  const engine = new Liquid({ strictFilters: true, parseLimit: MAX_LAYOUT_LENGTH });
  registerLiveryFilters(engine);
  for (const name of Object.keys(engine.filters)) {
    if (!ALLOWED_FILTERS.has(name)) engine.unregisterFilter(name);
  }
  for (const name of Object.keys(engine.tags)) {
    if (!ALLOWED_TAGS.has(name)) Reflect.deleteProperty(engine.tags, name);
  }
  return engine;
}

interface TokenProblem {
  /** A refused tag, as `{% name %}`. */
  tag?: string;
  /** A refused filter's name. */
  filter?: string;
  message: string;
}

function checkToken(token: TopLevelToken): TokenProblem[] {
  if (token instanceof TagToken) {
    if (!ALLOWED_TAGS.has(token.name)) {
      return [{ tag: `{% ${token.name} %}`, message: `{% ${token.name} %} isn't allowed` }];
    }
    if (token.name === "for" && !hasLoopLimit(token)) {
      return [
        {
          message: `{% ${token.content} %} needs a fixed limit of at most ${MAX_LOOP_LIMIT}, such as "limit: 10"`,
        },
      ];
    }
    return [];
  }
  if (TypeGuards.isOutputToken(token)) {
    return new Tokenizer(token.content, defaultOptions.operators)
      .readFilteredValue()
      .filters.filter((filter) => !ALLOWED_FILTERS.has(filter.name))
      .map((filter) => ({ filter: filter.name, message: `the "${filter.name}" filter` }));
  }
  return [];
}

/** `{% for x in xs limit: 10 %}`: the limit must be a number literal, so data can't raise it. */
function hasLoopLimit(token: TagToken): boolean {
  const args = new Tokenizer(token.args, defaultOptions.operators);
  args.readIdentifier(); // the loop variable
  args.readIdentifier(); // "in"
  args.readValue(); // the collection
  const limit = new Hash(args).hash["limit"];
  if (!TypeGuards.isNumberToken(limit)) return false;
  const value = Number(limit.getText());
  return Number.isInteger(value) && value >= 0 && value <= MAX_LOOP_LIMIT;
}
