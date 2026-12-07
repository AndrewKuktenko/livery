/**
 * Body designs → MJML (spec #27, "Body design model"). A resolved design takes the place of the
 * `<mj-text>` where the Layout prints `{{ slot.body }}`: in the default Layout, a shell, that's
 * the whole email (ADR 0049); a custom Layout's header and footer stay around it. Element Slots and the design's Liquid (URLs, conditionals) become opaque tokens, as
 * Slots do in compile.ts: MJML never sees Liquid, and the caller swaps each token back.
 *
 * MJML can't nest columns in a column, so a design with a columns Element splits the Layout's
 * section around the body: the Layout's content before the body and the design's Elements up to
 * the first columns Element stay in the section, each columns Element is a section of its own
 * (with the Layout section's background and side padding), and the rest follows in another. A
 * section Element splits it the same way, as a section of its own with one column; one holding
 * columns is rows of its own in an `<mj-wrapper>` (ADR 0091), and one outside the card ends the
 * card above it and starts it again below (ADR 0090).
 */
import {
  BodyDesign,
  childLists,
  DEFAULT_LOGO_WIDTH,
  DEFAULT_REPEAT_AS,
  DEFAULT_REPEAT_LIMIT,
  elementSlotName,
  isBand,
  isThemeColour,
  SOCIAL_NETWORK_NAMES,
  walkElements,
  type BoxStyle,
  type ConditionalElement,
  type Element,
  type RepeatElement,
  type SectionElement,
  type SectionStyle,
  type SocialElement,
  type SocialNetwork,
} from "@livery/contract";
import { checkSlotLiquid, RENDER_GLOBALS, slotVariables } from "@livery/render";
import { Parser } from "htmlparser2";
import { badAddressMessage, isUnsafeAddress } from "./addresses.ts";
import { escape, escapeText } from "./escape.ts";
import { PHONE_OWN_CLASS } from "./phone.ts";
import { formatVariablePath, schemaDeclares, slotCanRead } from "./variables.ts";

/** The class on a logo Element's image, which the plain-text part leaves out (text.ts). */
export const LOGO_CLASS = "livery-logo";

/** The class of an image that fills one of a columns Element's columns (`filledImages`). */
const FILL_CLASS = "livery-fill";

/**
 * MJML's HTML with each picture that fills a column made exactly as wide as the column, at every
 * window width. MJML writes such a picture's width in whole pixels (211 px in a column that is
 * 33% of 640 px, so 211.2 px), in a table that hugs it: a sliver of the row's colour shows beside
 * each picture of a row of them, and in a column narrower than those pixels (on a phone, in
 * columns kept side by side) the picture hangs over the next column. Here its table is as wide
 * as the column and no wider (`min-width` and `max-width` of 100%, which mail apps honour where
 * they round a width), and neither the table nor its cell pins the pixels: a width in pixels on
 * either is the least the column can be, whatever `max-width` says.
 *
 * Outlook on Windows knows neither property and lays columns out in whole pixels already: it
 * reads a table tag of its own, with the picture's pixels as its width.
 */
export function filledImages(html: string): string {
  return html.replaceAll(
    new RegExp(
      `(<td[^>]*class="[^"]*\\b${FILL_CLASS}\\b[^"]*"[^>]*>\\s*)(<table[^>]*style=")(border-collapse:collapse;border-spacing:0px;"[^>]*>)(\\s*<tbody>\\s*<tr>\\s*)<td\\s+style="width:(\\d+)px;">([^]*?<img[^>]*style=")`,
      "g",
    ),
    (_, cell: string, open: string, rest: string, row: string, width: string, image: string) => {
      const fill = "min-width:100%;max-width:100%;";
      return (
        `${cell}<!--[if mso | IE]>${open}${fill}width:${width}px;${rest}<![endif]-->` +
        `<!--[if !mso | IE]><!-->${open}${fill}${rest}<!--<![endif]-->` +
        `${row}<td>${image}${fill}`
      );
    },
  );
}

/** The class of a button with a width in pixels (`sizedButtons`). */
const SIZED_CLASS = "livery-sized";

/**
 * MJML's HTML with each button of a set width never wider than its column (docs/adr/0096). MJML
 * pins such a button's pixels twice, on its table and on its link, so in a narrower column (on a
 * phone) it hangs over the edge and widens the column with it. Here the table is the column's
 * width up to those pixels (`max-width`), and the link fills it, with no pixels of its own.
 *
 * Outlook on Windows doesn't know `max-width`: it reads a table tag of its own, with the pixels
 * as its width, and there the button keeps them.
 */
export function sizedButtons(html: string): string {
  return html.replaceAll(
    new RegExp(
      `(<td[^>]*class="[^"]*\\b${SIZED_CLASS}\\b[^"]*"[^>]*>\\s*)(<table[^>]*style="[^"]*?)width:(\\d+px);([^"]*"[^>]*>)([^]*?<a[^>]*style=")display:inline-block;width:\\d+px;`,
      "g",
    ),
    (_, cell: string, open: string, width: string, rest: string, link: string) =>
      `${cell}<!--[if mso | IE]>${open}width:${width};${rest}<![endif]-->` +
      `<!--[if !mso | IE]><!-->${open}width:100%;max-width:${width};${rest}<!--<![endif]-->` +
      `${link}display:block;`,
  );
}

/** The class of a columns Element's group whose columns fit their content (`fittedColumns`). */
const FIT_CLASS = "livery-fit";

/**
 * MJML's HTML with each columns Element that fits its columns to their content (docs/adr/0108)
 * as one table in the middle of its row, a cell per column. MJML can only give a column a share
 * of the row: its `inline-block` boxes at percents (and, for Outlook on Windows, a table of its
 * own with those widths in pixels). A table's cells are as wide as what's in them, so the row
 * is as wide as its columns together and `align="center"` puts it in the middle; where the row
 * is too narrow, words wrap inside their own cell, still beside the picture next to them. Every
 * mail app reads that table, Outlook on Windows too, so the group's own table for it goes, and
 * so do the columns' classes, whose media query would set them back to their shares above
 * phone width.
 */
export function fittedColumns(html: string): string {
  // MJML writes a tag's attributes on lines of their own.
  const open = new RegExp(
    `<div\\s+class="([^"]*)\\b${FIT_CLASS}\\b([^"]*)"\\s+style="([^"]*)"\\s*>`,
  );
  let out = html;
  for (let found = open.exec(out); found; found = open.exec(out)) {
    const start = found.index;
    const bodyStart = start + found[0].length;
    const end = closingDiv(out, bodyStart);
    if (end === undefined) break;
    const cells = topLevelDivs(out.slice(bodyStart, end)).map(({ style, inner }) => {
      const align = /vertical-align:(\w+)/.exec(style)?.[1] ?? "top";
      // A column's colour, where MJML put it on the column's box, goes on its cell.
      const colour = /background-color:[^;]+;/.exec(style)?.[0] ?? "";
      return `<td style="vertical-align:${align};padding:0;${colour}">${inner}</td>`;
    });
    const classes = `${found[1]}${found[2]}`.replace(/\s+/g, " ").trim();
    const style = found[3]!.replace("text-align:left", "text-align:center");
    const table =
      `<table align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="margin:0 auto;">` +
      `<tbody><tr>${cells.join("")}</tr></tbody></table>`;
    out = `${out.slice(0, start)}<div class="${classes}" style="${style}">${table}</div>${out.slice(end + "</div>".length)}`;
  }
  // The section's Outlook cell MJML derives from the class.
  return out.replaceAll(` class="${FIT_CLASS}-outlook"`, "");
}

/** Where the `</div>` closing the `<div>` whose content starts at `from` is, if it's there. */
function closingDiv(html: string, from: number): number | undefined {
  const tags = /<div\b|<\/div>/g;
  tags.lastIndex = from;
  let depth = 0;
  for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
    if (tag[0] === "</div>") {
      if (depth === 0) return tag.index;
      depth -= 1;
    } else depth += 1;
  }
  return undefined;
}

/** The `<div>`s directly in `html` (a group's columns): each one's style and what it holds. */
function topLevelDivs(html: string): { style: string; inner: string }[] {
  const divs: { style: string; inner: string }[] = [];
  const open = /<div\b[^>]*>/g;
  for (let tag = open.exec(html); tag; tag = open.exec(html)) {
    const innerStart = tag.index + tag[0].length;
    const end = closingDiv(html, innerStart);
    if (end === undefined) break;
    divs.push({
      style: /style="([^"]*)"/.exec(tag[0])?.[1] ?? "",
      inner: html.slice(innerStart, end),
    });
    open.lastIndex = end + "</div>".length;
  }
  return divs;
}

/** The class of a Box's column whose corners are rounded, with their radius (`clip-16`). */
const CLIP_CLASS = "livery-clip";

/**
 * MJML's HTML with each Box that has rounded corners clipping what it holds to them, so a
 * full-width button or picture at its top or bottom edge is rounded with it. MJML rounds the
 * Box's own table but lets what's in it draw over the corners: the column's `<div>` around that
 * table takes the same corners and `overflow:hidden`, which Apple Mail, Gmail, Outlook.com and
 * Yahoo honour. Outlook on Windows draws square corners anyway, the Box's included. The class
 * that marked the column (and the one MJML derives from it for Outlook) goes (ADR 0099).
 */
export function clippedBoxes(html: string): string {
  return html
    .replaceAll(
      new RegExp(`(<div\\s+class="[^"]*?) ${CLIP_CLASS}-(\\d+)("[^>]*? style="[^"]*)"`, "g"),
      (_, open: string, radius: string, style: string) =>
        `${open}${style}border-radius:${radius}px;overflow:hidden;"`,
    )
    .replaceAll(new RegExp(` class="${CLIP_CLASS}-\\d+-outlook"`, "g"), "");
}

/** The class of a Box's column with a height of its own, with its pixels (`livery-height-300`). */
const HEIGHT_CLASS = "livery-height";

/**
 * MJML's HTML with each Box that has a height of its own that tall (docs/adr/0102). MJML has no
 * height for a column: the cell that draws the Box (its colour, border and padding, around what
 * it holds, `vertical-align` set on it from the Box's content position) takes the height, as a
 * style and as the `height` attribute classic Outlook reads, less the Box's padding and border,
 * which are outside a cell's height and inside the Box's. A cell's height is the least it can
 * be, so what it holds grows it when it's taller. The class that marked the column (and the one
 * MJML derives from it for Outlook) goes.
 */
export function tallBoxes(html: string): string {
  return html
    .replaceAll(
      new RegExp(
        `(<div\\s+class="[^"]*?) ${HEIGHT_CLASS}-(\\d+)([^"]*"[^>]*>\\s*<table[^>]*>\\s*<tbody>\\s*<tr>\\s*<td)(\\s+style=")`,
        "g",
      ),
      (_, open: string, height: string, rest: string, style: string) =>
        `${open}${rest} height="${height}"${style}height:${height}px;`,
    )
    .replaceAll(
      new RegExp(` class="${HEIGHT_CLASS}-\\d+-outlook ?([^"]*)"`, "g"),
      (_, others: string) => (others === "" ? "" : ` class="${others}"`),
    );
}

/** A design that can't be compiled into this Layout. The message is the check's. */
export class DesignProblem extends Error {
  override name = "DesignProblem";
}

/** What compiling a design needs from compile.ts. */
export interface DesignContext {
  theme: Readonly<Record<string, string>>;
  /** The token that stands for an Element Slot's value (the caller fills it per locale). */
  slot(name: string): string;
  /**
   * A token that stands for `liquid`, the same in every locale (a URL, a conditional's tag).
   * With `repeats`, MJML may print it more than once (a background image's URL is in CSS, an
   * attribute and Outlook's VML).
   */
  literal(liquid: string, options?: { repeats?: boolean }): string;
}

/** A problem with a design, before it compiles. */
export interface DesignFinding {
  check: "design" | "urls" | "variables";
  message: string;
  /** An address that could harm whoever opens the email (`VersionCheck.unsafe`). */
  unsafe?: true;
}

/**
 * Problems with a design before it compiles: it must still be a valid design (the
 * contract's limits included, as they may have changed since it was written: columns hold no
 * columns or sections and a section no section, a condition's value fits a Liquid string, a font is
 * only font names), conditions test a variable, every button has a URL, a URL the sample may not
 * show (inside a conditional) is absolute https where its text says so, a background image's URL
 * can't end its CSS `url()`, and its URLs and conditions read only variables the Template's
 * schema declares.
 */
export function designProblems(design: unknown, schema?: Record<string, unknown>): DesignFinding[] {
  const parsed = BodyDesign.safeParse(design);
  if (!parsed.success) {
    return parsed.error.issues.map((issue) => ({ check: "design", message: issue.message }));
  }
  const problems: DesignFinding[] = [];
  const problem = (check: DesignFinding["check"], message: string, unsafe = false) =>
    problems.push({ check, message, ...(unsafe && { unsafe: true as const }) });
  const scopes = elementScopes(parsed.data, schema ?? {});
  walkElements(parsed.data.elements, (element) => {
    // What the Element's own variables are read against: the schema, and the items of the
    // repeats it's in.
    const scope = scopes.get(element.id) ?? schema ?? {};
    if (element.type === "conditional") {
      const refused = conditionProblem(element.id, element.condition);
      if (refused) problem("design", refused);
      const path = element.condition.variable.split(".");
      if (schema && !slotCanRead(scope, path)) {
        problem(
          "variables",
          `Element "${element.id}" tests ${element.condition.variable}, which its schema doesn't declare`,
        );
      }
    }
    if (element.type === "repeat") {
      const refused = repeatProblem(element);
      if (refused) problem("design", refused);
      const notList = schema && listProblem(scope, element.variable);
      if (notList) {
        problem(
          "variables",
          `Element "${element.id}" repeats for each item of ${element.variable}, which its schema ${notList}`,
        );
      }
    }
    if (element.type === "button" && element.url.trim() === "") {
      problem("urls", `a button (Element "${element.id}") goes nowhere: give it an address`);
    }
  });
  // The rendered sample's URLs are checked on the email; a conditional's may not render there.
  for (const url of designUrls(parsed.data)) {
    if (!url.conditional || url.source.trim() === "") continue;
    if (staticUrlAllowed(url.source, IMAGE_URLS.has(url.kind))) continue;
    problem(
      "urls",
      badAddressMessage(
        `${URL_WORDS[url.kind]} (Element "${url.element}")`,
        IMAGE_URLS.has(url.kind) ? "image" : "link",
        url.source,
      ),
      isUnsafeAddress(url.source, IMAGE_URLS.has(url.kind) ? "image" : "link"),
    );
  }
  // A background image's URL is in CSS `url('…')` too, where these would end it.
  for (const url of designUrls(parsed.data)) {
    if (url.kind !== "background image URL") continue;
    if (/['"()\\\s]/.test(url.source.trim().replaceAll(LIQUID_SPAN, ""))) {
      problem(
        "urls",
        `a background image (Element "${url.element}") has an address with quotes, brackets, backslashes or spaces in it, which mail apps can't read: rename the image's file without them, or upload it again`,
        // It would end its CSS `url('…')` and write the email's styles itself.
        true,
      );
    }
  }
  if (schema) {
    for (const { element, source } of designUrls(parsed.data)) {
      const scope = scopes.get(element) ?? schema;
      const undeclared = slotVariables(source)
        .filter((path) => path.length > 0 && !RENDER_GLOBALS.has(String(path[0])))
        .filter((path) => !slotCanRead(scope, path))
        .map(formatVariablePath);
      if (undeclared.length === 0) continue;
      problem(
        "variables",
        `Element "${element}" uses ${[...new Set(undeclared)].join(", ")}, which its schema doesn't declare`,
      );
    }
  }
  return problems;
}

/**
 * One of a design's URLs: a button's, an image's source, where an image links, or a section's
 * background image.
 */
export interface DesignUrl {
  element: string;
  /** How a check names it. */
  kind: "URL" | "image URL" | "link URL" | "background image URL" | "icon URL";
  source: string;
  /** Inside a conditional, so an email may not show it. */
  conditional: boolean;
}

/** Every Liquid output and tag. */
const LIQUID_SPAN = /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g;

/** What has each kind of design URL, as a check names it. */
const URL_WORDS: Record<DesignUrl["kind"], string> = {
  URL: "a button",
  "image URL": "an image",
  "link URL": "a link",
  "background image URL": "a background image",
  "icon URL": "an icon",
};

/**
 * Whether an image Element has no picture yet: no address, or only the `https://` the designer
 * starts a new Image block with.
 */
export function isEmptyImage(src: string): boolean {
  return /^(https?:\/\/)?$/i.test(src.trim());
}

/** The kinds of design URL a mail app loads as an image, which must be https. */
const IMAGE_URLS: ReadonlySet<DesignUrl["kind"]> = new Set([
  "image URL",
  "background image URL",
  "icon URL",
]);

/** Every URL in a design, in Element order. */
export function designUrls(design: BodyDesign): DesignUrl[] {
  const urls: DesignUrl[] = [];
  mapDesignUrls(design, (url) => {
    urls.push(url);
    return url.source;
  });
  return urls;
}

/** `design` with each URL replaced by what `replace` returns for it, in Element order. */
export function mapDesignUrls(design: BodyDesign, replace: (url: DesignUrl) => string): BodyDesign {
  const map = (elements: readonly Element[], conditional: boolean): Element[] =>
    elements.map((element): Element => {
      const url = (kind: DesignUrl["kind"], source: string) =>
        replace({ element: element.id, kind, source, conditional });
      switch (element.type) {
        case "button":
          return { ...element, url: url("URL", element.url) };
        case "logo":
          return {
            ...element,
            ...(element.src !== undefined && { src: url("image URL", element.src) }),
            ...(element.href !== undefined && { href: url("link URL", element.href) }),
          };
        case "image":
          return {
            ...element,
            src: url("image URL", element.src),
            ...(element.href !== undefined && { href: url("link URL", element.href) }),
          };
        case "section": {
          const image = element.style?.backgroundImage;
          return {
            ...element,
            ...(image !== undefined && {
              style: { ...element.style, backgroundImage: url("background image URL", image) },
            }),
            children: map(element.children, conditional),
          };
        }
        case "social":
          return {
            ...element,
            items: element.items.map((item) => ({
              ...item,
              href: url("link URL", item.href),
              ...(item.src !== undefined && { src: url("icon URL", item.src) }),
            })),
          };
        case "columns": {
          const row = element.style?.row;
          const image = row?.backgroundImage;
          return {
            ...element,
            ...(image !== undefined && {
              style: {
                ...element.style,
                row: { ...row, backgroundImage: url("background image URL", image) },
              },
            }),
            children: element.children.map((list) => map(list, conditional)),
          };
        }
        // An email may not show what's inside: the condition may not hold, the list may be empty.
        case "conditional":
        case "repeat":
          return { ...element, children: map(element.children, true) };
        default:
          return element;
      }
    });
  return { ...design, elements: map(design.elements, false) };
}

/**
 * Whether a design's URL is one a mail app loads safely, judged from its text before any Liquid:
 * an image's must be absolute https, a link's https, mailto: or tel:. Also true when Liquid
 * decides the start of it (the rendered sample is checked then).
 */
function staticUrlAllowed(source: string, image: boolean): boolean {
  const url = source.trim();
  const prefix = url.split(/\{[{%]/)[0]!;
  const allowed = image ? ["https:"] : ["https:", "mailto:", "tel:"];
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(prefix)?.[1]?.toLowerCase();
  if (prefix === url) return URL.canParse(url) && allowed.includes(new URL(url).protocol);
  if (scheme !== undefined) return allowed.includes(`${scheme}:`);
  return prefix === "" || allowed.some((start) => start.startsWith(prefix.toLowerCase()));
}

/** Liquid's own words: a condition on one of these would test the word, not a variable. */
const LIQUID_LITERALS: ReadonlySet<string> = new Set([
  "true",
  "false",
  "nil",
  "null",
  "empty",
  "blank",
]);

function conditionProblem(
  id: string,
  condition: ConditionalElement["condition"],
): string | undefined {
  const root = condition.variable.split(".")[0]!;
  if (LIQUID_LITERALS.has(root)) {
    return `Element "${id}" tests "${condition.variable}", which is a Liquid word, not a variable`;
  }
  const [open, close] = conditionTags(condition);
  const refused = checkSlotLiquid(`${open}${close}`);
  if (refused.length > 0) return `Element "${id}"'s condition: ${refused[0]!.message}`;
  return undefined;
}

/**
 * A conditional's Liquid: an allowlisted `if` that compares one schema variable with a literal.
 * "Is set" is `!= blank`: present and not false, nil, empty or only spaces.
 */
export function conditionTags(
  condition: ConditionalElement["condition"],
): [open: string, close: string] {
  const { variable, equals } = condition;
  const test =
    equals === undefined
      ? `${variable} != blank`
      : `${variable} == ${typeof equals === "string" ? `"${equals}"` : String(equals)}`;
  return [`{% if ${test} %}`, "{% endif %}"];
}

/**
 * A repeat's Liquid: an allowlisted `for` over one variable, with the fixed limit the allowlist
 * asks of every loop.
 */
export function repeatTags(element: RepeatElement): [open: string, close: string] {
  const as = element.as ?? DEFAULT_REPEAT_AS;
  const limit = element.limit ?? DEFAULT_REPEAT_LIMIT;
  return [`{% for ${as} in ${element.variable} limit: ${limit} %}`, "{% endfor %}"];
}

/** Names Liquid gives a meaning of its own: a repeat's item can't take one. */
const LOOP_WORDS: ReadonlySet<string> = new Set([...LIQUID_LITERALS, "forloop", ...RENDER_GLOBALS]);

function repeatProblem(element: RepeatElement): string | undefined {
  const as = element.as ?? DEFAULT_REPEAT_AS;
  if (LOOP_WORDS.has(as)) {
    return `Element "${element.id}" names its item "${as}", which Liquid uses: name it another way, like ${DEFAULT_REPEAT_AS}`;
  }
  const root = element.variable.split(".")[0]!;
  if (LIQUID_LITERALS.has(root)) {
    return `Element "${element.id}" repeats for each item of "${element.variable}", which is a Liquid word, not a variable`;
  }
  const [open, close] = repeatTags(element);
  const refused = checkSlotLiquid(`${open}${close}`);
  if (refused.length > 0) return `Element "${element.id}"'s repeat: ${refused[0]!.message}`;
  return undefined;
}

/**
 * Why `schema` doesn't make `variable` a list a repeat can go over ("doesn't declare", "declares
 * as a string, not a list"), or undefined when it does, or says nothing against it.
 */
function listProblem(schema: unknown, variable: string): string | undefined {
  const path = variable.split(".");
  if (!schemaDeclares(schema, path)) return "doesn't declare";
  const type = schemaAt(schema, path)?.type;
  const types = typeof type === "string" ? [type] : Array.isArray(type) ? type : [];
  if (types.length === 0 || types.includes("array")) return undefined;
  const named = types.map((name) => `${/^[aeiou]/.test(String(name)) ? "an" : "a"} ${name}`);
  return `declares as ${named.join(" or ")}, not a list`;
}

/** The schema of the variable at `path`, or undefined where the schema says nothing of it. */
function schemaAt(schema: unknown, path: readonly string[]): Record<string, unknown> | undefined {
  let node = schema;
  for (const segment of path) {
    const properties = isObject(node) ? node.properties : undefined;
    if (!isObject(properties) || !Object.hasOwn(properties, segment)) return undefined;
    node = properties[segment];
  }
  return isObject(node) ? node : undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The schema each Element inside a repeat reads its variables against, by Element ID: `schema`
 * with the item added under the repeat's `as` (its array's `items`, or anything when the schema
 * doesn't say) and Liquid's `forloop`. Elements outside every repeat aren't in it: they read
 * `schema` itself.
 */
export function elementScopes(
  design: BodyDesign,
  schema: Record<string, unknown>,
): Map<string, Record<string, unknown>> {
  const scopes = new Map<string, Record<string, unknown>>();
  const visit = (elements: readonly Element[], scope: Record<string, unknown>, inside: boolean) => {
    for (const element of elements) {
      if (inside) scopes.set(element.id, scope);
      const inner =
        element.type === "repeat"
          ? withItem(scope, element.as ?? DEFAULT_REPEAT_AS, element.variable)
          : scope;
      for (const list of childLists(element)) {
        visit(list, inner, inside || element.type === "repeat");
      }
    }
  };
  visit(design.elements, schema, false);
  return scopes;
}

/** `schema` with a repeat's item (`variable`'s array items) as `as`, and `forloop`. */
function withItem(
  schema: Record<string, unknown>,
  as: string,
  variable: string,
): Record<string, unknown> {
  // A schema that lists no properties declares anything already.
  if (!isObject(schema.properties)) return schema;
  const items = schemaAt(schema, variable.split("."))?.items;
  return {
    ...schema,
    properties: { ...schema.properties, [as]: isObject(items) ? items : {}, forloop: {} },
  };
}

/**
 * The rendered Layout MJML with `design` in the place of the `<mj-text>` holding `marker` (what
 * the Layout printed for `{{ slot.body }}`). Throws `DesignProblem` when the Layout doesn't place
 * the body where a design can go.
 */
export function placeDesign(
  layout: string,
  marker: string,
  design: BodyDesign,
  context: DesignContext,
): string {
  const where = `the Layout must print {{ slot.body }} once, alone in an <mj-text> in an <mj-column>, for a Body design to take its place`;
  if (count(layout, marker) !== 1) throw new DesignProblem(where);
  const text = parseMjml(layout, marker).find((node) => node.marker);
  const column = text?.parent;
  if (
    !text ||
    text.name !== "mj-text" ||
    layout.slice(text.openEnd, text.closeStart).trim() !== marker ||
    column?.name !== "mj-column"
  ) {
    throw new DesignProblem(where);
  }
  const textStyle = text.attributes;
  const rows = designRows(withThemeColours(design, context.theme).elements, context, textStyle);
  if (rows.every((row) => row.kind === "stack")) {
    return `${layout.slice(0, text.start)}${rows.map((row) => row.mjml).join("")}${layout.slice(text.end)}`;
  }

  const section = column.parent;
  const columnsInSection = section?.children.filter(
    (child) => child.name === "mj-column" || child.name === "mj-group",
  );
  if (section?.name !== "mj-section" || columnsInSection?.length !== 1) {
    throw new DesignProblem(
      `a Body design with columns needs the Layout's {{ slot.body }} in a section with one column, so the design's columns can split it`,
    );
  }

  const pieces = mergeStacks([
    { kind: "stack", mjml: layout.slice(column.openEnd, text.start) },
    ...rows,
    { kind: "stack", mjml: layout.slice(text.end, column.closeStart) },
  ]);
  // A section outside the card ends the card above it and starts it again below (ADR 0090):
  // the pieces between two of them are a card of their own, with its own top and bottom edge.
  const cards: Row[][] = [[]];
  for (const piece of pieces) {
    if (piece.outside) cards.push([piece], []);
    else cards.at(-1)!.push(piece);
  }
  const wrapped = section.parent?.name === "mj-wrapper";
  const emit = (piece: Row, host: Record<string, string>): string => {
    const sides =
      piece.margin === undefined
        ? {}
        : { "padding-left": `${piece.margin}px`, "padding-right": `${piece.margin}px` };
    if (piece.kind === "group") {
      // A section holding columns is rows of its own inside a wrapper with the Layout
      // section's look: MJML can't nest wrappers.
      if (wrapped) {
        throw new DesignProblem(
          `a section holding columns (or columns with a row background) puts itself in an <mj-wrapper>, so the Layout's {{ slot.body }} must be in a section directly in <mj-body>, not in an <mj-wrapper>`,
        );
      }
      return `<mj-wrapper${attrs({ ...host, ...piece.section, ...sides })}>${piece.mjml}</mj-wrapper>`;
    }
    if (piece.margin !== undefined) {
      // The Layout section's background shows `margin` px each side of the section's box.
      if (!piece.section)
        return `<mj-section${attrs({ ...host, ...sides })}>${piece.mjml}</mj-section>`;
      // A background covers its section's padding, so the image goes on a section inside a
      // wrapper that has the Layout section's look: MJML can't nest wrappers.
      if (wrapped) {
        throw new DesignProblem(
          `a section with a margin and a background image puts itself in an <mj-wrapper>, so the Layout's {{ slot.body }} must be in a section directly in <mj-body>, not in an <mj-wrapper>`,
        );
      }
      const inner = attrs({ ...piece.section, padding: "0px" });
      return `<mj-wrapper${attrs({ ...host, ...sides })}><mj-section${inner}>${piece.mjml}</mj-section></mj-wrapper>`;
    }
    const attributes = { ...host, ...piece.section };
    if (piece.kind === "columns")
      return `<mj-section${attrs(attributes)}>${piece.mjml}</mj-section>`;
    return `<mj-section${attrs(attributes)}><mj-column${attrs(column.attributes)}>${piece.mjml}</mj-column></mj-section>`;
  };
  // A band reaches the card's top or bottom edge where it starts or ends the card (ADR 0110),
  // as it reaches its sides: only where it does, the Layout section having no side padding.
  const sideless = sidePadding(section.attributes) === 0;
  const out = cards.flatMap((card) => {
    // Outside the card: on the page, with none of the Layout section's look.
    if (card[0]?.outside) return [emit(card[0], { padding: "0px" })];
    return edged(card, (piece, first, last) => {
      const host = splitSection(section.attributes, first, last);
      if (sideless && piece.band && first) host["padding-top"] = "0px";
      if (sideless && piece.band && last) host["padding-bottom"] = "0px";
      return emit(piece, host);
    });
  });
  return `${layout.slice(0, section.start)}${out.join("")}${layout.slice(section.end)}`;
}

/**
 * The pieces a section splits into, each as `emit` writes it given whether it is the first and
 * the last of them: the section's top and bottom edge (padding, border, corners) go on those. A
 * piece inside a conditional may not show, so where the pieces start or end with one, an empty
 * piece carries the edge instead.
 */
function edged(
  given: readonly Row[],
  emit: (piece: Row, first: boolean, last: boolean) => string,
): string[] {
  const pieces = [...given];
  if (pieces.length === 0) return [];
  if (pieces[0]?.kind === "raw") pieces.unshift({ kind: "stack", mjml: "" });
  if (pieces.at(-1)?.kind === "raw") pieces.push({ kind: "stack", mjml: "" });
  const sections = pieces.filter((piece) => piece.kind !== "raw");
  return pieces.map((piece) => {
    if (piece.kind === "raw") return piece.mjml;
    const index = sections.indexOf(piece);
    return emit(piece, index === 0, index === sections.length - 1);
  });
}

/**
 * `design` with each colour bound to the Brand (`theme.primaryColor`) replaced by the Theme's
 * value, so every Element further on sees plain colours.
 */
export function withThemeColours(
  design: BodyDesign,
  theme: Readonly<Record<string, string>>,
): BodyDesign {
  const bind = (element: Element): Element => {
    const style = "style" in element ? element.style : undefined;
    // A style's own values, and those of a columns Element's row inside it.
    const colours = (values: object): Record<string, unknown> =>
      Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
          key,
          typeof value === "string" && isThemeColour(value)
            ? (theme[value.slice("theme.".length)] ?? value)
            : typeof value === "object" && value !== null
              ? colours(value)
              : value,
        ]),
      );
    const bound = style && colours(style);
    const next = { ...element, ...(bound && { style: bound }) } as Element;
    if (next.type === "columns")
      return { ...next, children: next.children.map((c) => c.map(bind)) };
    if (next.type === "section" || next.type === "conditional" || next.type === "repeat") {
      return { ...next, children: next.children.map(bind) };
    }
    return next;
  };
  return { ...design, elements: design.elements.map(bind) };
}

/**
 * A piece of the body: column-level MJML (`stack`), section-level columns (a columns Element's,
 * or a section Element's one column), or a conditional's tag between sections (`raw`).
 */
type Row = {
  /**
   * `group`: a section Element holding columns, or columns with a row look of their own
   * (ADR 0091): section-level MJML, the rows inside it, for an `<mj-wrapper>`.
   */
  kind: "stack" | "columns" | "raw" | "group";
  mjml: string;
  /**
   * The attributes a section Element's background image sets over the Layout section's: on its
   * `<mj-section>`, or on a group's `<mj-wrapper>`.
   */
  section?: Record<string, string>;
  /** A section Element's margin: pixels of the Layout section's background left and right of it. */
  margin?: number;
  /** A section Element outside the card: on the page, with none of the Layout section's look. */
  outside?: boolean;
  /**
   * A band (`isBand`, ADR 0110): starting or ending the card, it takes the card's padding on
   * that side, so its colour reaches the card's edge.
   */
  band?: boolean;
  /**
   * Inside a section Element, a columns Element's own row colour and padding: the colour in
   * place of the section's for that row, the padding added to the section's (`striped`).
   */
  stripe?: Record<string, string>;
};

/** Adjacent stacks joined, and stacks with nothing in them dropped. */
function mergeStacks(rows: readonly Row[]): Row[] {
  const merged: Row[] = [];
  for (const row of rows) {
    const last = merged.at(-1);
    if (row.kind === "stack" && last?.kind === "stack") last.mjml += row.mjml;
    else merged.push({ ...row });
  }
  return merged.filter((row) => row.kind !== "stack" || row.mjml.trim() !== "");
}

/**
 * One of the sections the Layout's body section splits into: the Layout's attributes, with the
 * top border, padding and corners only on the first and the bottom ones only on the last, so the
 * pieces read as the one section they replace.
 */
function splitSection(
  attributes: Readonly<Record<string, string>>,
  first: boolean,
  last: boolean,
): Record<string, string> {
  const split = { ...attributes };
  // `border` draws all four sides: each piece keeps the sides it has of the whole.
  const border = split["border"];
  if (border !== undefined) {
    delete split["border"];
    for (const side of ["top", "right", "bottom", "left"]) split[`border-${side}`] ??= border;
  }
  if (!first) {
    delete split["border-top"];
    split["padding-top"] = "0px";
  }
  if (!last) {
    delete split["border-bottom"];
    split["padding-bottom"] = "0px";
  }
  const radius = split["border-radius"];
  if (radius !== undefined && !(first && last)) {
    const [topLeft, topRight, bottomRight, bottomLeft] = corners(radius);
    const kept = [
      first ? topLeft : "0",
      first ? topRight : "0",
      last ? bottomRight : "0",
      last ? bottomLeft : "0",
    ];
    if (kept.every((corner) => corner === "0")) delete split["border-radius"];
    else split["border-radius"] = kept.join(" ");
  }
  return split;
}

/** CSS `border-radius` (one to four values) as its four corners, top left first, clockwise. */
function corners(radius: string): [string, string, string, string] {
  const [a = "0", b = a, c = a, d = b] = radius.trim().split(/\s+/);
  return [a, b, c, d];
}

/**
 * Elements → rows. Columns and sections, and conditionals and repeats holding them, are rows of
 * their own.
 */
function designRows(
  elements: readonly Element[],
  context: DesignContext,
  textStyle: Readonly<Record<string, string>>,
  /** Inside a section Element: its rows are the section's, not the Layout section's. */
  inSection = false,
): Row[] {
  const rows: Row[] = [];
  for (const element of elements) {
    if (element.type === "columns") {
      const style = element.style ?? {};
      const row = style.row && Object.keys(style.row).length > 0 ? style.row : undefined;
      const fit = element.fit === true;
      const columns = element.children.map((children, index) => {
        const width = fit ? undefined : element.widths?.[index];
        const column = attrs({
          // Without widths, MJML splits the row equally (and the classes stay as they were).
          width: width === undefined ? undefined : `${width}%`,
          "vertical-align": style.verticalAlign,
          padding: cssPadding(style.padding),
          "background-color": mjmlColor(style.backgroundColor),
        });
        // Fitted, a column is as wide as what's in it: a picture there has its own width, not
        // the column's (`filledImages`).
        return `<mj-column${column}>${children.map((child) => columnMjml(child, context, textStyle, !fit)).join("")}</mj-column>`;
      });
      // An mj-group's columns keep their widths inline, so phones don't stack them; fitted,
      // `fittedColumns` makes the group one centred table.
      const mjml = fit
        ? `<mj-group css-class="${FIT_CLASS}">${columns.join("")}</mj-group>`
        : element.keepSideBySide
          ? `<mj-group>${columns.join("")}</mj-group>`
          : columns.join("");
      if (!row) rows.push({ kind: "columns", mjml });
      else if (inSection) {
        // The section frames it: the row's own colour and padding are this row's of it.
        rows.push({
          kind: "columns",
          mjml,
          stripe: defined({
            "background-color": mjmlColor(row.backgroundColor),
            padding: cssPadding(row.padding),
          }),
        });
      } else {
        const group = groupRow(row, [{ kind: "columns", mjml }], context);
        rows.push({ ...group, ...(isBand(element) && { band: true }) });
      }
    } else if (element.type === "section") {
      const section = sectionRow(element, context, textStyle);
      rows.push({ ...section, ...(isBand(element) && { band: true }) });
    } else if ((element.type === "conditional" || element.type === "repeat") && holdsRow(element)) {
      const [open, close] =
        element.type === "repeat" ? repeatTags(element) : conditionTags(element.condition);
      rows.push({ kind: "raw", mjml: `<mj-raw>${context.literal(open)}</mj-raw>` });
      rows.push(...designRows(element.children, context, textStyle, inSection));
      rows.push({ kind: "raw", mjml: `<mj-raw>${context.literal(close)}</mj-raw>` });
    } else {
      rows.push({ kind: "stack", mjml: columnMjml(element, context, textStyle) });
    }
  }
  return rows;
}

/** Whether `element` holds a columns Element or a section, which are section-level rows. */
function holdsRow(element: Element): boolean {
  let found = false;
  walkElements(childLists(element).flat(), (child) => {
    if (child.type === "columns" || child.type === "section") found = true;
  });
  return found;
}

/**
 * A section Element: a section of its own, with one column holding its Elements. A background
 * image goes on the `<mj-section>` (MJML draws it in CSS, a `background` attribute and VML for
 * Outlook), with the section's colour behind it for while it loads or when images are off, and
 * its corners clip it. Without one, the colour, corners and border go on the column, so the
 * section is a box inside the Layout section's padding and background.
 */
function sectionRow(
  element: SectionElement,
  context: DesignContext,
  textStyle: Readonly<Record<string, string>>,
): Row {
  const style = element.style ?? {};
  const outside = element.outside ? { outside: true } : {};
  // Holding columns, it's rows of its own (ADR 0091); without, one column as before.
  if (holdsRow(element)) {
    const inner = designRows(element.children, context, textStyle, true);
    return { ...groupRow(style, inner, context), ...outside };
  }
  const radius = px(style.borderRadius);
  const section = backgroundImage(style, context);
  const image = section !== undefined;
  // A height of its own goes on the cell that draws the Box (`tallBoxes`), which MJML writes
  // only for a column with padding: none of its own is padding of 0. A cell's height is inside
  // its padding and border, and the Box's is from edge to edge: less those.
  const [top, , bottom] = paddingSides(style.padding ?? "0px");
  const border = style.borderWidth ?? (style.borderColor === undefined ? 0 : 1);
  const height =
    style.height === undefined ? undefined : Math.max(0, style.height - top - bottom - 2 * border);
  const column = attrs({
    "background-color": image ? undefined : mjmlColor(style.backgroundColor),
    "border-radius": radius,
    border: cssBorder(style, context.theme),
    padding: cssPadding(style.padding) ?? (height === undefined ? undefined : "0px"),
    "vertical-align": height === undefined ? undefined : (style.verticalAlign ?? "top"),
    // Its corners clip what it holds (`clippedBoxes`), the clip's class last.
    "css-class":
      [
        height === undefined ? "" : `${HEIGHT_CLASS}-${height}`,
        style.borderRadius ? `${CLIP_CLASS}-${style.borderRadius}` : "",
      ]
        .filter(Boolean)
        .join(" ") || undefined,
  });
  const children = element.children.map((child) => columnMjml(child, context, textStyle));
  return {
    kind: "columns",
    mjml: `<mj-column${column}>${children.join("")}</mj-column>`,
    ...(section && { section }),
    ...(style.margin !== undefined && { margin: style.margin }),
    ...outside,
  };
}

/**
 * The `<mj-section>` (or `<mj-wrapper>`) attributes of a background image: the image, how it
 * fills, the colour behind it for while it loads or when images are off, and the corners that
 * clip it. Undefined with no image.
 */
function backgroundImage(
  style: SectionStyle,
  context: DesignContext,
): Record<string, string> | undefined {
  const image = style.backgroundImage?.trim();
  if (!image) return undefined;
  return defined({
    "background-url": context.literal(escapeText(image), { repeats: true }),
    "background-size": style.backgroundSize ?? "cover",
    "background-position": style.backgroundPosition ?? "center",
    "background-repeat": "no-repeat",
    "background-color": mjmlColor(style.backgroundColor),
    "border-radius": px(style.borderRadius),
  });
}

/**
 * Rows framed as one box (ADR 0091): a section Element holding columns, or a columns Element
 * with a row look of its own. Each row inside is an `<mj-section>` with the box's colour, and
 * the box's top edge (padding, border, corners) is on the first and its bottom edge on the
 * last, as the Layout's section splits. They go in an `<mj-wrapper>` with the Layout section's
 * look, so the card shows around the box, `margin` px each side.
 *
 * A background image can't span sections, so with one the wrapper itself carries it, edge to
 * edge (there is no margin then), and the rows inside are see-through.
 */
function groupRow(style: SectionStyle, inner: readonly Row[], context: DesignContext): Row {
  const image = backgroundImage(style, context);
  const frame = defined({
    "background-color": image ? undefined : mjmlColor(style.backgroundColor),
    "border-radius": image ? undefined : px(style.borderRadius),
    border: cssBorder(style, context.theme),
    padding: cssPadding(style.padding) ?? "0px",
  });
  const pieces = edged(mergeStacks(inner), (piece, first, last) => {
    const attributes = attrs(striped(splitSection(frame, first, last), piece.stripe));
    return piece.kind === "columns"
      ? `<mj-section${attributes}>${piece.mjml}</mj-section>`
      : `<mj-section${attributes}><mj-column>${piece.mjml}</mj-column></mj-section>`;
  });
  return {
    kind: "group",
    mjml: pieces.join(""),
    ...(image && { section: image }),
    ...(style.margin !== undefined && !image && { margin: style.margin }),
  };
}

/** The Layout section's padding left and right, in pixels (MJML's own is `20px 0`). */
function sidePadding(attributes: Readonly<Record<string, string>>): number {
  const [, right, , left] = paddingSides(attributes["padding"] ?? "20px 0");
  const side = (name: string, given: number) =>
    attributes[name] === undefined ? given : paddingSides(attributes[name])[0];
  return side("padding-right", right) + side("padding-left", left);
}

/**
 * One row's attributes inside a box: the box's piece for that row with the row's own stripe
 * over it. The stripe's colour takes the place of the box's for the row; its padding is added
 * to the box's on each side (the box's top only on the first row and bottom only on the last,
 * as `piece` has them), so a row with padding of its own still sits inside the box's.
 */
function striped(
  piece: Record<string, string>,
  stripe: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  if (stripe?.["padding"] === undefined) return { ...piece, ...stripe };
  const { "padding-top": top, "padding-bottom": bottom, ...rest } = piece;
  const [boxTop, right, boxBottom, left] = paddingSides(piece["padding"] ?? "0px");
  const own = paddingSides(stripe["padding"]);
  const sides = [
    (top === undefined ? boxTop : paddingSides(top)[0]) + own[0],
    right + own[1],
    (bottom === undefined ? boxBottom : paddingSides(bottom)[0]) + own[2],
    left + own[3],
  ];
  return { ...rest, ...stripe, padding: sides.map((side) => `${String(side)}px`).join(" ") };
}

/** CSS `padding` (one to four pixel values) as its four sides in pixels: top, right, bottom, left. */
function paddingSides(padding: string): [number, number, number, number] {
  const [a = 0, b = a, c = a, d = b] = padding
    .trim()
    .split(/\s+/)
    .map((side) => Number.parseFloat(side) || 0);
  return [a, b, c, d];
}

/**
 * One Element as column-level MJML. Every style prop the Element leaves out takes the Theme's
 * value; text also takes the attributes of the Layout's body `<mj-text>`, so it reads like the
 * classic body.
 */
function columnMjml(
  element: Element,
  context: DesignContext,
  textStyle: Readonly<Record<string, string>>,
  /**
   * In one of a columns Element's columns, whose width is a percent of the email's and so often
   * not a whole number of pixels (33% of 640 px is 211.2 px).
   */
  inColumns = false,
): string {
  const { theme } = context;
  switch (element.type) {
    case "logo": {
      // Its own image, else the Brand's; with neither, nothing.
      const own = element.src?.trim();
      const src = own ? context.literal(escapeText(own)) : theme.logoUrl?.trim();
      if (!src) return "";
      return `<mj-image${attrs({
        src,
        alt: element.alt ?? theme.senderName ?? "",
        href:
          element.href === undefined ? undefined : context.literal(escapeText(element.href.trim())),
        width: `${element.width ?? DEFAULT_LOGO_WIDTH}px`,
        "css-class": LOGO_CLASS,
        ...box(element.style ?? {}),
      })} />`;
    }
    case "html":
      return `<mj-text${attrs({
        "font-family": theme.fontFamily,
        color: theme.textColor,
        ...textStyle,
        ...box(element.style ?? {}),
      })}>${context.slot(elementSlotName(element.id, "html"))}</mj-text>`;
    case "text": {
      const style = element.style ?? {};
      return `<mj-text${attrs({
        "font-family": theme.fontFamily,
        color: theme.textColor,
        ...textStyle,
        ...box(style),
        ...(style.color && { color: mjmlColor(style.color) }),
        ...defined({
          "font-family": style.fontFamily?.trim(),
          "font-size": px(style.fontSize),
          "font-weight": style.fontWeight === undefined ? undefined : String(style.fontWeight),
          "line-height": px(style.lineHeight),
          "letter-spacing": letterSpacing(style.letterSpacing),
          // Its own size on phones, which `phoneMjml` reads and turns into phone classes.
          "css-class":
            style.phoneFontSize === undefined
              ? undefined
              : `${PHONE_OWN_CLASS}${style.phoneFontSize}`,
        }),
      })}>${context.slot(elementSlotName(element.id, "text"))}</mj-text>`;
    }
    case "button": {
      const style = element.style ?? {};
      return `<mj-button${attrs({
        href:
          element.url.trim() === "" ? undefined : context.literal(escapeText(element.url.trim())),
        "background-color": mjmlColor(style.buttonColor) ?? theme.primaryColor,
        color: mjmlColor(style.textColor) ?? "#ffffff",
        "font-family": style.fontFamily?.trim() ?? theme.fontFamily,
        "border-radius": px(style.borderRadius),
        border: cssBorder(style, theme),
        width: style.fullWidth ? "100%" : px(style.width),
        // A width in pixels gives way to a narrower column: marked, for `sizedButtons`.
        "css-class": !style.fullWidth && style.width !== undefined ? SIZED_CLASS : undefined,
        "font-size": px(style.fontSize),
        "font-weight": style.fontWeight === undefined ? undefined : String(style.fontWeight),
        "letter-spacing": letterSpacing(style.letterSpacing),
        "inner-padding": cssPadding(style.innerPadding),
        ...box(style),
      })}>${context.slot(elementSlotName(element.id, "label"))}</mj-button>`;
    }
    case "image":
      // No picture yet: nothing, not a broken image. A publish is refused over it (compile.ts).
      if (isEmptyImage(element.src)) return "";
      return `<mj-image${attrs({
        src: context.literal(escapeText(element.src.trim())),
        alt: context.slot(elementSlotName(element.id, "alt")),
        href:
          element.href === undefined ? undefined : context.literal(escapeText(element.href.trim())),
        width: element.width === undefined ? undefined : `${element.width}px`,
        // With no width of its own a picture fills its column: marked, for `filledImages`.
        "css-class": inColumns && element.width === undefined ? FILL_CLASS : undefined,
        "border-radius": px(element.style?.borderRadius),
        ...box(element.style ?? {}),
      })} />`;
    case "divider": {
      const style = element.style ?? {};
      return `<mj-divider${attrs({
        "border-color": mjmlColor(style.color) ?? theme.primaryColor,
        "border-width": `${style.thickness ?? 1}px`,
        "border-style": style.lineStyle,
        ...box(style),
      })} />`;
    }
    case "spacer":
      return `<mj-spacer${attrs({ height: `${element.height}px` })} />`;
    case "social":
      return socialMjml(element, context);
    case "conditional":
    case "repeat": {
      const [open, close] =
        element.type === "repeat" ? repeatTags(element) : conditionTags(element.condition);
      const children = element.children.map((child) =>
        columnMjml(child, context, textStyle, inColumns),
      );
      return `<mj-raw>${context.literal(open)}</mj-raw>${children.join("")}<mj-raw>${context.literal(close)}</mj-raw>`;
    }
    default:
      // designProblems refuses sections and columns in a section or columns, the only places
      // they get here.
      throw new DesignProblem(`Element "${element.id}": email can't nest sections or columns`);
  }
}

/** Where MJML's social icons are (white glyphs, served over https by Mailjet). */
const SOCIAL_ICONS = "https://www.mailjet.com/images/theme/v1/icons/ico-social/";

/**
 * How each network's icon is drawn: MJML's own (by `name`; `-noshare` links to the URL as
 * written, not to the network's "share this" page), or, for networks MJML has no name for, an
 * icon of the same set by its URL, on the network's colour. WhatsApp and custom icons have none.
 */
const SOCIAL_ICON: Partial<
  Record<SocialNetwork, { name: string } | { src: string; color: string }>
> = {
  facebook: { name: "facebook-noshare" },
  instagram: { name: "instagram-noshare" },
  x: { name: "x-noshare" },
  youtube: { name: "youtube-noshare" },
  linkedin: { name: "linkedin-noshare" },
  pinterest: { name: "pinterest-noshare" },
  tiktok: { src: `${SOCIAL_ICONS}tiktok.png`, color: "#000000" },
  threads: { src: `${SOCIAL_ICONS}threads.png`, color: "#000000" },
};

/** A social row: one `<mj-social-element>` per icon, linked, with its alt text. */
function socialMjml(element: SocialElement, context: DesignContext): string {
  const style = element.style ?? {};
  const icons = element.items.map((item) => {
    const icon = SOCIAL_ICON[item.network];
    const src = item.src?.trim();
    return `<mj-social-element${attrs({
      ...(icon && "name" in icon && { name: icon.name }),
      href: context.literal(escapeText(item.href.trim())),
      src: src ? context.literal(escapeText(src)) : icon && "src" in icon ? icon.src : undefined,
      alt: item.alt ?? SOCIAL_NETWORK_NAMES[item.network],
      // A picture of its own sits on nothing, unless the row sets a colour behind every icon.
      "background-color":
        mjmlColor(style.iconColor) ??
        (src && icon ? "transparent" : icon && "color" in icon ? icon.color : undefined),
    })}></mj-social-element>`;
  });
  return `<mj-social${attrs({
    mode: "horizontal",
    "icon-size": px(style.iconSize),
    "inner-padding": px(style.iconPadding),
    ...box(style),
  })}>${icons.join("")}</mj-social>`;
}

/**
 * The style props every Element has, as MJML attributes: only the ones it sets, so what it
 * leaves out keeps the attribute it would have had (the Layout's body `<mj-text>`'s, for text).
 */
function box(style: BoxStyle): Record<string, string> {
  return defined({
    padding: cssPadding(style.padding),
    align: style.align,
    "container-background-color": mjmlColor(style.backgroundColor),
  });
}

/**
 * A button's or a section's border as CSS: its width (1 when only a colour is set) and colour
 * (the Theme's primary colour when only a width is), or undefined for none.
 */
function cssBorder(
  style: { borderColor?: string; borderWidth?: number },
  theme: Readonly<Record<string, string>>,
): string | undefined {
  const width = style.borderWidth ?? (style.borderColor === undefined ? 0 : 1);
  if (width === 0) return undefined;
  return `${width}px solid ${mjmlColor(style.borderColor) ?? theme.primaryColor ?? "#000000"}`;
}

/** A design's padding as MJML gets it: each bare `0` the contract takes, as `0px`. */
function cssPadding(padding: string | undefined): string | undefined {
  return padding
    ?.split(" ")
    .map((side) => (side === "0" ? "0px" : side))
    .join(" ");
}

/** Letter spacing in pixels, to one decimal as the contract takes it: never 1e-7px. */
function letterSpacing(value: number | undefined): string | undefined {
  return px(value === undefined ? undefined : Number(value.toFixed(1)));
}

/**
 * An Element's colour as MJML takes it: MJML's colour attributes refuse `#RRGGBBAA`, so one with
 * transparency is `rgba()`; `#RGB`, `#RRGGBB` and `transparent` stay as they are.
 */
function mjmlColor(color: string | undefined): string | undefined {
  const hex = color && /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!hex) return color;
  const [red, green, blue, alpha] = hex.slice(1).map((pair) => Number.parseInt(pair, 16));
  // MJML's rgba() takes an alpha of one digit and up to three decimals.
  return `rgba(${red},${green},${blue},${Number((alpha! / 255).toFixed(3))})`;
}

/** A number of pixels as CSS (`12px`), or undefined. */
function px(value: number | undefined): string | undefined {
  return value === undefined ? undefined : `${value}px`;
}

/** `attributes` without the ones left undefined. */
function defined(attributes: Readonly<Record<string, string | undefined>>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(attributes).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

/** MJML attributes, each value escaped; undefined ones left out. */
function attrs(attributes: Readonly<Record<string, string | undefined>>): string {
  return Object.entries(attributes)
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .map(([name, value]) => ` ${name}="${escape(value)}"`)
    .join("");
}

/** An element of the rendered Layout MJML, by where it sits in the source. */
interface MjmlNode {
  name: string;
  attributes: Record<string, string>;
  start: number;
  /** Just past the opening tag. */
  openEnd: number;
  /** Where the closing tag starts. */
  closeStart: number;
  /** Just past the closing tag. */
  end: number;
  parent?: MjmlNode;
  children: MjmlNode[];
  /** Its own text holds the marker. */
  marker?: boolean;
}

/** Every element of an MJML document, in source order, with positions and parents. */
function parseMjml(mjml: string, marker: string): MjmlNode[] {
  const nodes: MjmlNode[] = [];
  const stack: MjmlNode[] = [];
  const parser = new Parser(
    {
      onopentag(name, attributes) {
        const parent = stack.at(-1);
        const node: MjmlNode = {
          name,
          attributes,
          start: parser.startIndex,
          openEnd: parser.endIndex + 1,
          closeStart: parser.endIndex + 1,
          end: parser.endIndex + 1,
          parent,
          children: [],
        };
        parent?.children.push(node);
        nodes.push(node);
        stack.push(node);
      },
      onclosetag(_name, implied) {
        const node = stack.pop();
        if (!node || implied) return;
        node.closeStart = parser.startIndex;
        node.end = parser.endIndex + 1;
      },
      ontext(text) {
        const node = stack.at(-1);
        if (node && text.includes(marker)) node.marker = true;
      },
    },
    { recognizeSelfClosing: true },
  );
  parser.end(mjml);
  return nodes;
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}
