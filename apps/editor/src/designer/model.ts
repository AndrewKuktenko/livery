/**
 * The designer's state and every change it makes, as pure functions: a Body design and its
 * Element Slots' text at one level. Nothing here knows about React, the API or a level; the
 * dashboard (pages/template-body.tsx) and a common email store the result their own way.
 */
import { variableName } from "@/components/variable-picker";
import {
  DEFAULT_LOCALE,
  DEFAULT_REPEAT_AS,
  ELEMENT_STARTING_TEXT,
  MAX_DEPTH,
  MAX_ELEMENTS,
  canonicalJson,
  childLists,
  copyOfSection,
  elementSlotOf,
  elementSlots,
  localeChain,
  newElementId,
  walkElements,
  type BodyDesign,
  type Element,
  type ElementType,
  type ListVariable,
  type RowElementType,
  type SectionContent,
  type SocialItem,
} from "@livery/contract";

/** Element Slot → locale → its text, at the level being edited (or inherited from above). */
export type ElementTexts = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** What the designer edits, and what undo and redo step through. */
export interface DesignerState {
  design: BodyDesign;
  /** The level's own Element Slot text, only for Elements in `design`. */
  texts: ElementTexts;
}

/**
 * A list of Elements: the body's top level (`root`), or one child list of a columns Element
 * (one per column), a section, a conditional or a repeat (one): `{elementId}/{index}`.
 */
export type ListId = string;
export const ROOT: ListId = "root";

export function childListId(parentId: string, index: number): ListId {
  return `${parentId}/${index}`;
}

/** The type of the Element a list belongs to, and the list's index in it; none for the root. */
function parentOf(list: ListId): { id: string; index: number } | undefined {
  if (list === ROOT) return undefined;
  const slash = list.lastIndexOf("/");
  return { id: list.slice(0, slash), index: Number(list.slice(slash + 1)) };
}

/** Where an Element sits: its list, its index there, and its depth (top level: 1). */
export interface Place {
  list: ListId;
  index: number;
  depth: number;
}

/** Every Element's place, by ID. */
export function places(elements: readonly Element[]): Map<string, Place> {
  const found = new Map<string, Place>();
  const visit = (list: readonly Element[], id: ListId, depth: number) => {
    list.forEach((element, index) => {
      found.set(element.id, { list: id, index, depth });
      childLists(element).forEach((children, column) =>
        visit(children, childListId(element.id, column), depth + 1),
      );
    });
  };
  visit(elements, ROOT, 1);
  return found;
}

export function findElement(elements: readonly Element[], id: string): Element | undefined {
  let found: Element | undefined;
  walkElements(elements, (element) => {
    if (element.id === id) found = element;
  });
  return found;
}

/** The Elements of `list`, or undefined when no such list is in the design. */
export function listElements(elements: readonly Element[], list: ListId): Element[] | undefined {
  if (list === ROOT) return [...elements];
  const parent = parentOf(list);
  const owner = parent && findElement(elements, parent.id);
  return owner ? childLists(owner)[parent.index] : undefined;
}

/** `elements` with `edit` applied to the list `list`, wherever it is. */
function editList(
  elements: readonly Element[],
  list: ListId,
  edit: (items: Element[]) => Element[],
  here: ListId = ROOT,
): Element[] {
  const current = here === list ? edit([...elements]) : [...elements];
  return current.map((element) => {
    if (element.type === "columns") {
      return {
        ...element,
        children: element.children.map((column, index) =>
          editList(column, list, edit, childListId(element.id, index)),
        ),
      };
    }
    if (element.type === "section" || element.type === "conditional" || element.type === "repeat") {
      return {
        ...element,
        children: editList(element.children, list, edit, childListId(element.id, 0)),
      };
    }
    return element;
  });
}

/** Inserts `element` into `list` at `index` (the end when past it). */
export function insertElement(
  design: BodyDesign,
  element: Element,
  list: ListId,
  index: number,
): BodyDesign {
  const placed = insideTheCard(element, list);
  return {
    ...design,
    elements: editList(design.elements, list, (items) => items.toSpliced(index, 0, placed)),
  };
}

/**
 * `element` as `list` can hold it: only a box at the email's top level can be outside the card
 * (docs/adr/0090), so one put anywhere else is on the card again.
 */
function insideTheCard(element: Element, list: ListId): Element {
  if (list === ROOT || element.type !== "section" || !element.outside) return element;
  const { outside: _outside, ...box } = element;
  return box;
}

export function removeElement(design: BodyDesign, id: string): BodyDesign {
  const place = places(design.elements).get(id);
  if (!place) return design;
  return {
    ...design,
    elements: editList(design.elements, place.list, (items) => items.filter((e) => e.id !== id)),
  };
}

/**
 * Moves an Element to `list` at `index`, counted once it has left its old place (so, in its own
 * list, `index` is where it ends up, as with arrayMove).
 */
export function moveElement(
  design: BodyDesign,
  id: string,
  list: ListId,
  index: number,
): BodyDesign {
  const element = findElement(design.elements, id);
  if (!element) return design;
  return insertElement(removeElement(design, id), element, list, index);
}

/** Replaces the Element `id` with what `update` makes of it. */
export function updateElement(
  design: BodyDesign,
  id: string,
  update: (element: Element) => Element,
): BodyDesign {
  const place = places(design.elements).get(id);
  if (!place) return design;
  return {
    ...design,
    elements: editList(design.elements, place.list, (items) =>
      items.map((element) => (element.id === id ? update(element) : element)),
    ),
  };
}

/** Every Element ID in `element`'s subtree, its own included. */
export function subtreeIds(element: Element): Set<string> {
  const ids = new Set<string>();
  walkElements([element], (inner) => ids.add(inner.id));
  return ids;
}

/**
 * Whether a Box holds columns, directly or in a conditional or repeat: it's then rows of its own
 * in the email (docs/adr/0091).
 */
export function holdsColumns(element: Element): boolean {
  let found = false;
  walkElements(childLists(element).flat(), (child) => {
    if (child.type === "columns") found = true;
  });
  return found;
}

/**
 * Where a block is, as its Properties need to know it: at the email's top level, and in a Box
 * (the nearest row around it; conditionals and repeats between don't count).
 */
export function blockPlace(
  elements: readonly Element[],
  id: string,
): { topLevel: boolean; inBox: boolean } {
  const all = places(elements);
  const place = all.get(id);
  let inBox = false;
  for (let parent = place && parentOf(place.list); parent;) {
    const owner = findElement(elements, parent.id);
    if (owner?.type === "section") inBox = true;
    if (owner?.type === "section" || owner?.type === "columns") break;
    const above = all.get(parent.id);
    parent = above ? parentOf(above.list) : undefined;
  }
  return { topLevel: place?.list === ROOT, inBox };
}

/** How many levels deep `element`'s subtree goes (a leaf: 1). */
function height(element: Element): number {
  return 1 + Math.max(0, ...childLists(element).flatMap((list) => list.map(height)));
}

/**
 * The rows (columns, boxes) in `element`'s subtree, its own included, with no other row between
 * them and where `element` is put: a box first, as it's refused in more places.
 */
function outerRows(element: Element): RowElementType[] {
  const found = new Set<RowElementType>();
  const visit = (inner: Element) => {
    if (inner.type === "columns" || inner.type === "section") found.add(inner.type);
    else for (const list of childLists(inner)) list.forEach(visit);
  };
  visit(element);
  return (["section", "columns"] as const).filter((type) => found.has(type));
}

/**
 * Why `element` can't go into `list` of `design` (with `element` already out of it), or
 * undefined when it can. Publish refuses the same designs (packages/compile).
 */
export function cannotPlace(
  design: BodyDesign,
  element: Element,
  list: ListId,
): string | undefined {
  if (listElements(design.elements, list) === undefined) return "That list isn't in the design";
  if (element.type === "synced" && list !== ROOT) {
    return "A synced section can't go inside another block, only between the email's top blocks";
  }
  if (elementCount(design.elements) + subtreeIds(element).size > MAX_ELEMENTS) {
    return `An email holds at most ${MAX_ELEMENTS} blocks, and this one is full`;
  }
  let depth = 0;
  // The nearest row (columns or a box) around the list: a box holds columns, and email nests no
  // deeper (docs/adr/0091).
  let row: RowElementType | undefined;
  for (let parent = parentOf(list); parent;) {
    depth++;
    const owner = findElement(design.elements, parent.id);
    if (owner?.type === "columns" || owner?.type === "section") row ??= owner.type;
    const place = owner && places(design.elements).get(owner.id);
    parent = place ? parentOf(place.list) : undefined;
  }
  // Of the block and what it holds, a row that can't have that row as its nearest.
  const what = row && outerRows(element).find((type) => row === "columns" || type === "section");
  if (row && what) {
    const inside =
      row === "section" ? "another box" : what === "columns" ? "other columns" : "columns";
    const subject = what === "section" ? "A box" : "Columns";
    // The block itself, or one it holds (columns in a conditional).
    return element.type === what
      ? `${subject} can't go inside ${inside}`
      : `It holds ${what === "section" ? "a box" : "columns"}, and ${subject.toLowerCase()} can't go inside ${inside}`;
  }
  if (depth + height(element) > MAX_DEPTH) {
    return `Blocks can only be ${MAX_DEPTH} levels deep, and this would be one more`;
  }
  return undefined;
}

/** Every list of `design`: the email itself, then each column, box, conditional and repeat. */
export function allLists(design: BodyDesign): ListId[] {
  const lists: ListId[] = [ROOT];
  walkElements(design.elements, (owner) => {
    childLists(owner).forEach((_, index) => lists.push(childListId(owner.id, index)));
  });
  return lists;
}

/**
 * What explains a block type that its name alone doesn't: the palette's and the Properties
 * panel's help for it.
 */
export const BLOCK_HELP: Partial<Record<ElementType, string>> = {
  section:
    "A full-width band of the email with its own background. It holds text, buttons, images, dividers, spacers and columns, but not another box. For a banner, give the box a background image and a height, and put the words in the middle.",
  html: "Your own HTML, for what the other blocks can't do.",
  conditional: "Shows its blocks only when a field is filled in, like a discount code.",
  repeat: "Shows its blocks once for each item in a list, like each night of a stay.",
};

/** How many Elements `elements` holds, containers and what they hold included. */
function elementCount(elements: readonly Element[]): number {
  let count = 0;
  walkElements(elements, () => count++);
  return count;
}

/**
 * A copy of the Element `id` (and everything it holds, each with a new ID) right after it, with
 * a copy of its text in every locale. Undefined if there's no such Element.
 */
export function duplicateElement(
  state: DesignerState,
  id: string,
): { state: DesignerState; id: string } | undefined {
  const element = findElement(state.design.elements, id);
  const place = places(state.design.elements).get(id);
  if (!element || !place) return undefined;
  const ids = new Map([...subtreeIds(element)].map((old) => [old, newElementId()]));
  const copy = JSON.parse(
    JSON.stringify(element).replace(/"(el_[A-Za-z0-9]+)"/g, (match, old: string) =>
      ids.has(old) ? `"${ids.get(old) ?? old}"` : match,
    ),
  ) as Element;
  const texts: Record<string, Readonly<Record<string, string>>> = { ...state.texts };
  for (const [slot, locales] of Object.entries(state.texts)) {
    const [owner, prop] = slot.split(".");
    const renamed = owner && ids.get(owner);
    if (renamed && prop) texts[`${renamed}.${prop}`] = locales;
  }
  return {
    state: {
      design: insertElement(state.design, copy, place.list, place.index + 1),
      texts,
    },
    id: copy.id,
  };
}

/** The Element types in the order the palette lists them. */
export const PALETTE: readonly ElementType[] = [
  "logo",
  "text",
  "button",
  "image",
  "divider",
  "spacer",
  "social",
  "section",
  "columns",
  "html",
  "conditional",
  "repeat",
];

export const TYPE_LABELS: Record<ElementType, string> = {
  logo: "Logo",
  html: "HTML",
  text: "Text",
  button: "Button",
  image: "Image",
  divider: "Divider",
  spacer: "Spacer",
  social: "Social",
  section: "Box",
  columns: "Columns",
  conditional: "Conditional block",
  repeat: "Repeat",
  synced: "Synced section",
};

/** A type as a sentence names a block of it: "Columns block", "Conditional block". */
export function blockWords(type: ElementType): string {
  const label = TYPE_LABELS[type];
  return label.endsWith(" block") || type === "synced" ? label : `${label} block`;
}

/** The icons a new social row starts with: the three networks most Workspaces are on. */
const STARTING_SOCIAL: readonly SocialItem[] = [
  { network: "facebook", href: "https://facebook.com/" },
  { network: "instagram", href: "https://instagram.com/" },
  { network: "x", href: "https://x.com/" },
];

/**
 * A new Element of `type` and its starting text. A conditional tests the first of `variables`
 * and a repeat goes over the first of `lists`; with none, there's nothing to test or repeat,
 * and it can't be made (undefined).
 */
export function createElement(
  type: ElementType,
  variables: readonly string[],
  lists: readonly ListVariable[] = [],
): { element: Element; texts: ElementTexts } | undefined {
  const id = newElementId();
  const text = ELEMENT_STARTING_TEXT[type];
  const slot = elementSlotOf({ id, type });
  const texts: ElementTexts = text && slot ? { [slot]: { [DEFAULT_LOCALE]: text } } : {};
  switch (type) {
    // The Brand's logo, and the Brand's colours wherever a colour is left out (ADR 0049).
    case "logo":
      return { element: { id, type }, texts };
    case "html":
      return { element: { id, type }, texts };
    case "text":
      return { element: { id, type }, texts };
    case "button":
      return { element: { id, type, url: "https://" }, texts };
    case "image":
      return { element: { id, type, src: "https://" }, texts };
    case "divider":
      return { element: { id, type }, texts };
    case "spacer":
      return { element: { id, type, height: 24 }, texts };
    case "social":
      return { element: { id, type, items: [...STARTING_SOCIAL] }, texts };
    case "section":
      return { element: { id, type, children: [] }, texts };
    case "columns":
      return { element: { id, type, children: [[], []] }, texts };
    case "repeat": {
      const [list] = lists;
      return list ? { element: { id, type, variable: list.path, children: [] }, texts } : undefined;
    }
    // A Saved section is added from the palette's Sections (sections.tsx).
    case "synced":
      return undefined;
    case "conditional":
      break;
  }
  const [variable] = variables;
  if (!variable) return undefined;
  return { element: { id, type, condition: { variable }, children: [] }, texts };
}

/** What a repeat calls its item, and the list it goes over: "item in nights". */
export function describeRepeat(element: Extract<Element, { type: "repeat" }>): string {
  return `${element.as ?? DEFAULT_REPEAT_AS} in ${element.variable}`;
}

/**
 * The lists a repeat at `list` can go over, and the variables an Element there can read: the
 * Template's, and before them each enclosing repeat's item (`item`, `item.name`, its lists as
 * `item.lines`) and `forloop.index`, innermost first.
 */
export function scopeAt(
  design: BodyDesign,
  list: ListId,
  variables: readonly string[],
  lists: readonly ListVariable[],
): { variables: string[]; lists: ListVariable[] } {
  const repeats: Extract<Element, { type: "repeat" }>[] = [];
  const all = places(design.elements);
  for (let parent = parentOf(list); parent;) {
    const owner = findElement(design.elements, parent.id);
    if (owner?.type === "repeat") repeats.unshift(owner);
    const place = owner && all.get(owner.id);
    parent = place ? parentOf(place.list) : undefined;
  }
  let known = [...lists];
  const scoped: { variables: string[]; lists: ListVariable[] }[] = [];
  for (const repeat of repeats) {
    const as = repeat.as ?? DEFAULT_REPEAT_AS;
    const over = known.find((candidate) => candidate.path === repeat.variable);
    const fields = over && over.fields.length > 0 ? over.fields.map((f) => `${as}.${f}`) : [as];
    const inner = (over?.lists ?? []).map((nested) => ({
      ...nested,
      path: `${as}.${nested.path}`,
    }));
    scoped.unshift({ variables: [...fields, "forloop.index"], lists: inner });
    known = [...inner, ...known];
  }
  return {
    variables: [...new Set([...scoped.flatMap((scope) => scope.variables), ...variables])],
    lists: [...scoped.flatMap((scope) => scope.lists), ...lists],
  };
}

/** "25/50/25", for a columns Element with widths; undefined for equal ones. */
export function describeWidths(element: Extract<Element, { type: "columns" }>): string | undefined {
  return element.widths?.join("/");
}

/** Keeps only the text of Element Slots the design has. */
export function textsOf(design: BodyDesign, texts: ElementTexts): ElementTexts {
  const kept = new Set(elementSlots(design));
  return Object.fromEntries(Object.entries(texts).filter(([slot]) => kept.has(slot)));
}

/** `texts` with one Element Slot's text in one locale set ("" removes it). */
export function withText(
  texts: ElementTexts,
  slot: string,
  locale: string,
  value: string,
): ElementTexts {
  const { [locale]: _old, ...others } = texts[slot] ?? {};
  const locales = value === "" ? others : { ...others, [locale]: value };
  const { [slot]: _slot, ...rest } = texts;
  return Object.keys(locales).length === 0 ? rest : { ...rest, [slot]: locales };
}

/**
 * Whether a text has words to translate: letters outside its fields and its markup. A text that
 * is only a field, a number or punctuation (`{{ order.total }}`) reads the same in every language.
 */
export function hasWords(source: string): boolean {
  const plain = source
    .replace(/\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ");
  return /\p{L}/u.test(plain);
}

/**
 * Whether an Element's words still show the English in `locale` (docs/adr/0119): a text or a
 * button whose text no locale in the chain before en-US has, and whose English has words to
 * translate. Never in English itself, and never for an image's description or an HTML block,
 * which fall back to the English without counting as left to write.
 */
export function inEnglish(element: Element, locale: string, texts: ElementTexts): boolean {
  if (locale === DEFAULT_LOCALE) return false;
  if (element.type !== "text" && element.type !== "button") return false;
  const slot = elementSlotOf(element);
  if (!slot) return false;
  for (const candidate of localeChain(locale)) {
    const value = texts[slot]?.[candidate];
    if (value) return candidate === DEFAULT_LOCALE && hasWords(value);
  }
  return false;
}

/**
 * An Element Slot's text as a recipient in `locale` gets it: the first locale in the chain that
 * has one, this level's own before what's inherited from above (ADR 0004).
 */
export function textIn(
  slot: string,
  locale: string,
  own: ElementTexts,
  inherited: ElementTexts = {},
): string | undefined {
  for (const candidate of localeChain(locale)) {
    const value = own[slot]?.[candidate] ?? inherited[slot]?.[candidate];
    if (value) return value;
  }
  return undefined;
}

/** Elements that run or load active content: the API refuses them (packages/compile, html.ts). */
const REFUSED_TAGS = "script, iframe, frame, frameset, object, embed, applet, base, meta";

/** URL schemes that run code, as a browser reads them: spaces and control characters dropped. */
const SCRIPT_SCHEME = /^(javascript|vbscript|livescript):/;

/** `text` lower-cased, without spaces or control characters (code points 0 to 32). */
function squeezed(text: string): string {
  let kept = "";
  for (let at = 0; at < text.length; at++) {
    if (text.charCodeAt(at) > 32) kept += text.charAt(at);
  }
  return kept.toLowerCase();
}

/**
 * Whether an html Element's HTML holds something that would run, so it can't be saved: what the
 * API refuses (packages/compile, html.ts), read as HTML. Only tags and their attributes count, so
 * text that reads "one = two" or mentions "javascript:" is fine.
 */
export function htmlRunsCode(html: string): boolean {
  if (/<\s*\/?\s*script\b/i.test(html)) return true;
  const parsed = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  if (parsed.querySelector(REFUSED_TAGS)) return true;
  for (const element of parsed.body.querySelectorAll("*")) {
    for (const { name, value } of element.attributes) {
      const scheme = squeezed(value);
      if (name.startsWith("on") || SCRIPT_SCHEME.test(scheme)) return true;
      if (name === "style" && (scheme.includes("expression(") || /(java|vb)script:/.test(scheme))) {
        return true;
      }
    }
  }
  for (const style of parsed.querySelectorAll("style")) {
    const css = squeezed(style.textContent);
    if (css.includes("expression(") || /(java|vb)script:/.test(css)) return true;
  }
  return false;
}

/**
 * What in an html Element's HTML some inboxes drop, in a few words each: the editor's quick
 * reading of the publish check's (`htmlUnsupported`, packages/compile/src/html.ts), whose
 * warnings say what to use instead.
 */
const DROPPED: readonly (readonly [RegExp, string])[] = [
  [/<\s*style\b/i, "a <style>"],
  [/(^|[;{\s"'])position\s*:\s*(?!static\b)[a-z]/i, "CSS position"],
  [/(^|[;{\s"'])display\s*:\s*(inline-)?(flex|grid)\b/i, "flex or grid layouts"],
  [/<\s*svg\b/i, "<svg> images"],
  [/<\s*(form|input|select|textarea|button)\b/i, "forms"],
  [/<\s*(video|audio)\b/i, "video or audio"],
];

/** The things in `html` some inboxes drop (`DROPPED`), in that order. */
export function htmlDroppedByInboxes(html: string): string[] {
  return DROPPED.filter(([pattern]) => pattern.test(html)).map(([, words]) => words);
}

/** What an HTML block that runs code says, wherever a save waits for it to be fixed. */
export const HTML_RUNS_CODE =
  "Emails can't hold scripts, event handlers (onclick…) or javascript: links. Remove them to save.";

/**
 * Whether any html Element's text in `texts`, in `locale` (the one the editor edits), would run
 * something. Text in other languages isn't edited here, so it doesn't hold a save back.
 */
export function textsRunCode(texts: ElementTexts, locale: string = DEFAULT_LOCALE): boolean {
  return Object.entries(texts).some(([slot, locales]) => {
    const html = locales[locale];
    return slot.endsWith(".html") && html !== undefined && htmlRunsCode(html);
  });
}

/** A text's words without its HTML, for names and the body's approximation. */
/** `texts` without `slot`'s text in `locale`: what that locale shows while it has none of its own. */
export function withoutLocale(texts: ElementTexts, slot: string, locale: string): ElementTexts {
  const { [locale]: _mine, ...others } = texts[slot] ?? {};
  return { ...texts, [slot]: others };
}

export function plainText(html: string): string {
  return html
    .replace(/<(br|\/p|\/div|\/h\d|\/li)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function excerpt(html: string | undefined): string | undefined {
  // A variable reads as its name, as its chip does: "Hi First name", never Liquid.
  const named = html?.replace(/\{\{-?\s*([A-Za-z_][\w.]*)[^}]*\}\}/g, (_, path: string) =>
    variableName(path),
  );
  const words = named && plainText(named).replace(/\s+/g, " ");
  if (!words) return undefined;
  return words.length > 40 ? `${words.slice(0, 39)}…` : words;
}

/** "Discount is filled in", 'Guest tier is "gold"': the detail by its name, never its code. */
export function describeCondition(element: Extract<Element, { type: "conditional" }>): string {
  const { variable, equals } = element.condition;
  const detail = variableName(variable);
  return equals === undefined ? `${detail} is filled in` : `${detail} is ${JSON.stringify(equals)}`;
}

/**
 * An Element's name wherever the designer names one (the body, its buttons, the properties and
 * the drag announcements): its type and what it says, so it stays the same as it moves.
 */
export function elementName(
  element: Element,
  locale: string,
  own: ElementTexts,
  inherited?: ElementTexts,
): string {
  const slot = elementSlotOf(element);
  const words = slot ? excerpt(textIn(slot, locale, own, inherited)) : undefined;
  switch (element.type) {
    case "logo":
      return element.src === undefined ? "Logo" : "Logo (own image)";
    case "html":
      return words ? `HTML "${words}"` : "HTML (empty)";
    case "text":
      return words ? `Text "${words}"` : "Text (empty)";
    case "button":
      return words ? `Button "${words}"` : "Button (no label)";
    case "image":
      return words ? `Image "${words}"` : "Image";
    case "divider":
      return "Divider";
    case "spacer":
      return "Spacer";
    case "social":
      return `Social (${element.items.length} ${element.items.length === 1 ? "icon" : "icons"})`;
    case "section":
      return element.outside
        ? "Box (outside the card)"
        : hasPicture(element.style?.backgroundImage)
          ? "Box (background image)"
          : "Box";
    case "columns": {
      const widths = describeWidths(element);
      return `${element.children.length} columns${widths ? ` (${widths})` : ""}`;
    }
    case "repeat":
      return `Repeat: for each ${describeRepeat(element)}`;
    case "synced":
      return "Synced section";
    case "conditional":
      break;
  }
  return `Conditional block: if ${describeCondition(element)}`;
}

/** Whether a background address is a picture: not empty, and not just its "https://" yet. */
function hasPicture(address: string | undefined): boolean {
  const trimmed = address?.trim() ?? "";
  return trimmed !== "" && trimmed !== "https://";
}

/**
 * A list's name: "the email", "Column 2 of 2 columns", "Shown if discount is set", "For each
 * item in nights", or a box's own name ("Box").
 */
export function listName(
  design: BodyDesign,
  list: ListId,
  locale: string,
  own: ElementTexts,
): string {
  const parent = parentOf(list);
  const owner = parent && findElement(design.elements, parent.id);
  if (!parent || !owner) return "the email";
  if (owner.type === "conditional") return `Shown if ${describeCondition(owner)}`;
  if (owner.type === "repeat") return `For each ${describeRepeat(owner)}`;
  if (owner.type === "section") return elementName(owner, locale, own);
  return `Column ${parent.index + 1} of ${elementName(owner, locale, own)}`;
}

/**
 * The Elements `ids` (one list's, in its order) and their text, as a Saved section's content:
 * what "Save as section" stores (docs/adr/0066).
 */
export function sectionContent(state: DesignerState, ids: readonly string[]): SectionContent {
  const elements = ids.flatMap((id) => {
    const element = findElement(state.design.elements, id);
    return element ? [element] : [];
  });
  const design: BodyDesign = { version: 1, elements };
  return { design, texts: textsOf(design, state.texts) };
}

/**
 * The Elements of one list from `from` to `to`, both included, in the list's order: what a
 * Shift-click selects. Just `from` when `to` is in another list, or absent.
 */
export function selectedRun(
  elements: readonly Element[],
  from: string,
  to: string | undefined,
): string[] {
  const all = places(elements);
  const start = all.get(from);
  const end = to === undefined ? undefined : all.get(to);
  if (!start) return [];
  if (!end || end.list !== start.list) return [from];
  const items = listElements(elements, start.list) ?? [];
  const [low, high] =
    start.index <= end.index ? [start.index, end.index] : [end.index, start.index];
  return items.slice(low, high + 1).map((element) => element.id);
}

/** `state` with the run `ids` (one list's) replaced by `element`, where the first of them was. */
export function replaceRun(
  state: DesignerState,
  ids: readonly string[],
  element: Element,
): DesignerState {
  const first = ids[0] === undefined ? undefined : places(state.design.elements).get(ids[0]);
  if (!first) return state;
  let design = state.design;
  for (const id of ids) design = removeElement(design, id);
  design = insertElement(design, element, first.list, first.index);
  return { design, texts: textsOf(design, state.texts) };
}

/** `state` without the Elements `ids`, and their text. */
export function removeRun(state: DesignerState, ids: readonly string[]): DesignerState {
  let design = state.design;
  for (const id of ids) design = removeElement(design, id);
  return { design, texts: textsOf(design, state.texts) };
}

/** A synced block's name, by its section's: `Section "My footer"`. */
export function syncedName(sectionName: string | undefined): string {
  return sectionName ? `Section "${sectionName}"` : "Synced section";
}

/** A new synced Element for a Saved section. */
export function syncedElement(sectionId: string): Element {
  return { id: newElementId(), type: "synced", sectionId };
}

/**
 * A Saved section's Elements as the email's own: each with a new ID, and their text with them.
 * What adding it without Keep in sync, and "Edit for this email only", put in.
 */
export function sectionCopy(content: SectionContent): {
  elements: Element[];
  texts: ElementTexts;
} {
  return copyOfSection(content, newElementId);
}

/** `state` with `elements` (and `texts`) added to `list` from `index` on, in order. */
export function insertElements(
  state: DesignerState,
  elements: readonly Element[],
  texts: ElementTexts,
  list: ListId,
  index: number,
): DesignerState {
  let design = state.design;
  elements.forEach((element, offset) => {
    design = insertElement(design, element, list, index + offset);
  });
  return { design, texts: { ...state.texts, ...texts } };
}

/**
 * The synced Element `id` replaced by a copy of `content` (`sectionCopy`): "Edit for this email
 * only". Also answers the copy's first Element, to select.
 */
export function detachSection(
  state: DesignerState,
  id: string,
  content: SectionContent,
): { state: DesignerState; first: string | undefined } {
  const place = places(state.design.elements).get(id);
  if (!place) return { state, first: undefined };
  const copy = sectionCopy(content);
  const without = { design: removeElement(state.design, id), texts: state.texts };
  return {
    state: insertElements(without, copy.elements, copy.texts, place.list, place.index),
    first: copy.elements[0]?.id,
  };
}

/**
 * Whether `after` changes, moves or removes one of the Locked blocks `locked` (docs/adr/0067),
 * or what one holds: the API refuses such a design, and the email couldn't be saved again.
 */
export function breaksLocks(
  before: BodyDesign,
  after: BodyDesign,
  locked: ReadonlySet<string>,
): boolean {
  const was = places(before.elements);
  const now = places(after.elements);
  for (const id of locked) {
    const old = findElement(before.elements, id);
    if (!old) continue;
    const next = findElement(after.elements, id);
    if (!next || canonicalJson(next) !== canonicalJson(old)) return true;
    if (was.get(id)?.list !== now.get(id)?.list) return true;
  }
  return false;
}

/** A footer at the end of an email: small, centred lines, as a first design or a template has. */
export function isFooter(element: Element | undefined): boolean {
  return (
    element?.type === "text" &&
    element.style?.align === "center" &&
    element.style.fontSize !== undefined &&
    element.style.fontSize <= 13
  );
}

/**
 * `state` with a new ID for each of its own Elements whose ID is in `taken` (a synced section's,
 * which compile puts in beside them), their text moved with them: two Elements of one email
 * never share an ID, however its sections were saved.
 */
export function withoutClashes(state: DesignerState, taken: ReadonlySet<string>): DesignerState {
  const renamed = new Map<string, string>();
  walkElements(state.design.elements, (element) => {
    if (element.type !== "synced" && taken.has(element.id)) renamed.set(element.id, newElementId());
  });
  if (renamed.size === 0) return state;
  const rename = (element: Element): Element => {
    const id = renamed.get(element.id) ?? element.id;
    if (element.type === "columns") {
      return { ...element, id, children: element.children.map((column) => column.map(rename)) };
    }
    if (childLists(element).length > 0) {
      const { children } = element as Element & { children: Element[] };
      return { ...element, id, children: children.map(rename) } as Element;
    }
    return { ...element, id };
  };
  const texts: Record<string, Readonly<Record<string, string>>> = {};
  for (const [slot, locales] of Object.entries(state.texts)) {
    const dot = slot.indexOf(".");
    const owner = renamed.get(slot.slice(0, dot));
    texts[owner ? `${owner}${slot.slice(dot)}` : slot] = locales;
  }
  return { design: { ...state.design, elements: state.design.elements.map(rename) }, texts };
}

/** Every Element ID in `elements`, those they hold included. */
export function elementIds(elements: readonly Element[]): Set<string> {
  const ids = new Set<string>();
  walkElements(elements, (element) => ids.add(element.id));
  return ids;
}

/** Why `sectionId` can't go into `list` synced, or undefined: it sits at the top level, once. */
export function cannotSync(
  design: BodyDesign,
  sectionId: string,
  list: ListId,
): string | undefined {
  if (list !== ROOT) {
    return "A synced section can't go inside another block, only between the email's top blocks";
  }
  if (design.elements.some((e) => e.type === "synced" && e.sectionId === sectionId)) {
    return "This email already has this section, synced";
  }
  return undefined;
}
