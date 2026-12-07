/**
 * An email's design as the MCP tools hand it to an assistant: the Body design's Elements with
 * each one's words inline (a text's `text`, a button's `label`, an image's `alt`, an HTML
 * block's `html`), where the API keeps them apart as Element Slots (`el_….text`). `get_design`
 * puts them in; `set_design` takes them out again, makes an ID for a block without one, and
 * says what's wrong with a design in plain words that name the block, before anything is
 * stored. The design rules themselves are the contract's (`BodyDesign`), the ones the API and
 * the editor use.
 */
import {
  BodyDesign,
  ELEMENT_SLOT_PROPS,
  elementSlotName,
  newElementId,
  readText,
  walkElements,
  type Element,
  type ElementSlotProp,
} from "@livery/contract";

/** Each Element type that has words, and the prop its words go in inline: `ELEMENT_SLOT_PROPS`. */
const INLINE_PROP: Readonly<Record<string, ElementSlotProp>> = ELEMENT_SLOT_PROPS;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A design as an assistant wrote it, split into the design the API stores and the words. */
export interface SplitDesign {
  /** The Elements, each with an ID, without their inline words. */
  elements: unknown[];
  /** Element Slot name (`el_….text`) → the words given for it. */
  texts: Map<string, string>;
  /** Inline words that aren't a string, by where they are. */
  problems: string[];
}

/**
 * Takes each block's inline words out of `elements` and gives a block without an `id` a new
 * one. Works on what was sent, before it's checked, and changes nothing it doesn't understand:
 * the check (`designProblems`) then names what's wrong.
 */
export function splitDesign(elements: unknown[]): SplitDesign {
  const texts = new Map<string, string>();
  const problems: string[] = [];
  const visit = (list: unknown[]): unknown[] =>
    list.map((raw) => {
      if (!isObject(raw)) return raw;
      const element: Record<string, unknown> = { ...raw };
      if (element.id === undefined) element.id = newElementId();
      const prop = typeof element.type === "string" ? INLINE_PROP[element.type] : undefined;
      if (prop !== undefined && Object.hasOwn(element, prop)) {
        const words = element[prop];
        delete element[prop];
        if (typeof words === "string") {
          texts.set(elementSlotName(String(element.id), prop), words);
        } else {
          problems.push(`${blockName(element)}: its ${prop} is words, a string`);
        }
      }
      if (element.type === "columns" && Array.isArray(element.children)) {
        element.children = element.children.map((column) =>
          Array.isArray(column) ? visit(column) : column,
        );
      } else if (Array.isArray(element.children)) {
        element.children = visit(element.children);
      }
      return element;
    });
  return { elements: visit(elements), texts, problems };
}

/** The design with each block's words inline, from its Element Slots' values. */
export function joinDesign(
  elements: readonly Element[],
  textOf: (slot: string) => string | undefined,
): unknown[] {
  const visit = (list: readonly Element[]): unknown[] =>
    list.map((element) => {
      const out: Record<string, unknown> = { ...element };
      const prop = INLINE_PROP[element.type];
      if (prop !== undefined) {
        const words = textOf(elementSlotName(element.id, prop));
        if (words !== undefined) out[prop] = words;
      }
      if (element.type === "columns") out.children = element.children.map(visit);
      else if ("children" in element) out.children = visit(element.children);
      return out;
    });
  return visit(elements);
}

/** A block in words: `the button el_ab12 ("Shop now")`. */
function blockName(element: Record<string, unknown>, words?: string): string {
  const type = typeof element.type === "string" ? element.type : "block";
  const id = typeof element.id === "string" ? ` ${element.id}` : "";
  const shown = words?.replace(/<[^>]*>/g, "").trim();
  return `The ${type}${id}${shown ? ` (${JSON.stringify(shown.length > 40 ? `${shown.slice(0, 39)}…` : shown)})` : ""}`;
}

/**
 * What's wrong with a design, in plain words, each naming the block it's about and the prop:
 * `The button el_x ("Shop now"), style.buttonColor: Use a hex colour like #1a73e8 …`. Empty when
 * the design is one the API stores.
 */
export function designProblems(
  design: { version: 1; elements: unknown[] },
  texts: ReadonlyMap<string, string>,
): string[] {
  const parsed = BodyDesign.safeParse(design);
  if (parsed.success) return [];
  const problems: string[] = [];
  for (const issue of parsed.error.issues.slice(0, 12)) {
    // The deepest block on the issue's path, and the path from there.
    let at: unknown = design;
    let block: Record<string, unknown> | undefined;
    let from = 0;
    issue.path.forEach((segment, index) => {
      at =
        isObject(at) || Array.isArray(at)
          ? (at as Record<PropertyKey, unknown>)[segment]
          : undefined;
      if (isObject(at) && typeof at.type === "string" && index > 0) {
        block = at;
        from = index + 1;
      }
    });
    const rest = issue.path.slice(from).map(String).join(".");
    const prop = block && typeof block.type === "string" ? INLINE_PROP[block.type] : undefined;
    const words =
      block && prop && typeof block.id === "string"
        ? texts.get(elementSlotName(block.id, prop))
        : undefined;
    const where = block
      ? `${blockName(block, words)}${rest ? `, ${rest}` : ""}`
      : issue.path.length > 0
        ? issue.path.map(String).join(".")
        : "The design";
    problems.push(`${where}: ${issueWords(issue)}`);
  }
  return problems;
}

function issueWords(issue: {
  code: string;
  message: string;
  keys?: readonly string[];
  path: readonly PropertyKey[];
}): string {
  if (issue.code === "unrecognized_keys" && issue.keys) {
    return `${issue.keys.map((key) => JSON.stringify(key)).join(", ")} isn't a property it has (see set_design's description for each block's props)`;
  }
  if (
    issue.path.at(-1) === "type" &&
    (issue.code === "invalid_union" || /discriminator/i.test(issue.message))
  ) {
    return `its "type" isn't a block Livery has: use text, button, image, logo, divider, spacer, social, section, columns, conditional, repeat or html`;
  }
  return issue.message;
}

/**
 * What a text's words are stored as (docs/adr/0098): the form the editor writes when it can show
 * all of them (`readText`), else as written, and the API warns.
 */
export function storedText(slot: string, value: string): string {
  if (!slot.endsWith(".text")) return value;
  const read = readText(value);
  return read.lost.length === 0 ? read.kept : value;
}

/** The variables a value prints, by their first name: `booking` for `{{ booking.date }}`. */
function variableRoots(value: string): string[] {
  return [...value.matchAll(/\{\{-?\s*([A-Za-z_]\w*)/g)].map(([, root]) => root!);
}

/**
 * The details a design's words and links use that the email doesn't have, each with where it's
 * used: they'd print nothing, and the publish checks refuse them. `known` are the email's
 * details; the Theme (`theme`), the Workspace's details (`workspace`), `forloop` and a repeat's
 * item are always there.
 */
export function unknownDetails(
  design: { elements: readonly Element[] },
  texts: ReadonlyMap<string, string>,
  known: ReadonlySet<string>,
): string[] {
  const allowed = new Set([...known, "theme", "workspace", "forloop"]);
  walkElements(design.elements, (element) => {
    if (element.type === "repeat") allowed.add(element.as ?? "item");
  });
  const found = new Map<string, Set<string>>();
  const note = (value: string, where: string) => {
    for (const root of variableRoots(value)) {
      if (allowed.has(root)) continue;
      const places = found.get(root) ?? new Set<string>();
      places.add(where);
      found.set(root, places);
    }
  };
  for (const [slot, value] of texts) note(value, slot);
  walkElements(design.elements, (element) => {
    for (const prop of ["url", "src", "href"] as const) {
      const value = (element as Record<string, unknown>)[prop];
      if (typeof value === "string") note(value, `${element.id}.${prop}`);
    }
  });
  return [...found].map(
    ([root, places]) =>
      `{{ ${root} }} (in ${[...places].join(", ")}) isn't one of this email's details: add it with set_details, or it prints nothing and the publish checks refuse it`,
  );
}

/** The Element Slots of a design's blocks that have no words: they'd show empty. */
export function wordlessBlocks(
  design: { elements: readonly Element[] },
  hasWords: (slot: string) => boolean,
): string[] {
  const empty: string[] = [];
  walkElements(design.elements, (element) => {
    if (element.type !== "text" && element.type !== "button") return;
    const slot = elementSlotName(element.id, INLINE_PROP[element.type]!);
    if (!hasWords(slot)) empty.push(`${blockName(element)} has no words yet`);
  });
  return empty;
}
