/**
 * Emails fit phones (issue #90, docs/adr/0104). `phoneMjml` marks a design's MJML tags with the
 * phone value each would have (`lv-p-f32`: text 32px on a phone), by the rule in the contract;
 * `phoneStyles` then writes one phone `<style>` for the classes the HTML holds. A tag is marked
 * only where its phone value differs, so an email with nothing to shrink is as it was.
 */
import {
  PHONE_BREAKPOINT,
  PHONE_WIDTH,
  phoneIconPadding,
  phoneLineHeight,
  phoneSidePadding,
  phoneTextSize,
  textSize,
} from "@livery/contract";
import { Parser } from "htmlparser2";
import { liquidShapesTag } from "./links.ts";
import { SIZED_LINE } from "./text-sizes.ts";

/** A Text's own phone size, as columnMjml marks it for `phoneMjml` (`lv-p-o12`). */
export const PHONE_OWN_CLASS = "lv-p-o";

/** Headings are these multiples of their Text's size, as mail apps and headings.ts make them. */
const HEADINGS: Readonly<Record<string, number>> = { h1: 2, h2: 1.5, h3: 1.17 };

/** Each phone class's CSS, by its letters: `.c` is the class, `N` its number. */
const RULES: Readonly<Record<string, (n: number) => string>> = {
  // A Text's words are in the `<div>` inside its cell.
  f: (n) => `>div{font-size:${n}px!important}`,
  l: (n) => `>div{line-height:${n}px!important}`,
  // A button's label is its link (or, with no address, a paragraph).
  b: (n) => ` a,.c p{font-size:${n}px!important}`,
  pl: (n) => `{padding-left:${n}px!important}`,
  pr: (n) => `{padding-right:${n}px!important}`,
  // A Box's or row's padding is on the cell inside its `<div>`.
  sl: (n) => `>table>tbody>tr>td{padding-left:${n}px!important}`,
  sr: (n) => `>table>tbody>tr>td{padding-right:${n}px!important}`,
  // A social icon's padding is on the cell of its row.
  i: (n) => `>td{padding:${n}px!important}`,
  w: (n) => `{font-size:${n}px!important;line-height:${n * SIZED_LINE}px!important}`,
  h: (n) => `{font-size:${n}px!important;line-height:1.2!important}`,
};

/**
 * `html` (a Text's Slot value) with its words of a size of their own (a span's `font-size`) and
 * its headings marked with their phone size: words by the rule (`phoneTextSize`), or in
 * proportion to their Text's own phone size when it chose one; headings from
 * their Text's: `size` its own (or the Layout's), `own` its size on phones if it chose one.
 * In a design kept as designed on phones (`keep`, docs/adr/0109), only a Text's own phone size
 * changes them. A tag Liquid writes part of is left as it is.
 */
export function phoneWords(
  html: string,
  text: { size: number; own?: number },
  keep = false,
): string {
  const rule = (size: number) => (keep ? size : phoneTextSize(size));
  const marks: { start: number; end: number; name: string }[] = [];
  const parser = new Parser({
    onopentag(tag, attributes) {
      let desktop: number | undefined;
      let phone: number | undefined;
      let letter = "w";
      if (tag === "span") {
        desktop = textSize(/(?:^|;)\s*font-size\s*:\s*([^;]+)/i.exec(attributes.style ?? "")?.[1]);
        // With a size of its Text's own on phones, in proportion to it; else by the rule.
        phone =
          desktop === undefined
            ? undefined
            : text.own === undefined
              ? rule(desktop)
              : Math.round((desktop * text.own) / text.size);
      } else if (Object.hasOwn(HEADINGS, tag)) {
        const times = HEADINGS[tag]!;
        desktop = Math.round(text.size * times);
        phone = text.own === undefined ? rule(desktop) : Math.round(text.own * times);
        letter = "h";
      }
      if (desktop === undefined || phone === undefined || phone === desktop) return;
      marks.push({
        start: parser.startIndex,
        end: parser.endIndex + 1,
        name: `lv-p-${letter}${phone}`,
      });
    },
  });
  parser.end(html);
  let out = "";
  let at = 0;
  for (const { start, end, name } of marks) {
    out += html.slice(at, start) + withClass(html.slice(start, end), name);
    at = end;
  }
  return out + html.slice(at);
}

/** An opening tag with `name` first in its class; as it is when Liquid writes part of it. */
function withClass(tag: string, name: string): string {
  if (liquidShapesTag(tag)) return tag;
  const classed = /\sclass\s*=\s*(["'])/i.exec(tag);
  if (classed) {
    const from = classed.index + classed[0].length;
    return `${tag.slice(0, from)}${name} ${tag.slice(from)}`;
  }
  const space = /^<\w+/.exec(tag)![0].length;
  return `${tag.slice(0, space)} class="${name}"${tag.slice(space)}`;
}

/**
 * `html` with one phone `<style>` before `</head>`: a rule for each phone class it holds, once,
 * inside a media query for screens narrower than `PHONE_BREAKPOINT`. In a `<style>` of its own,
 * so a mail app that refuses it keeps MJML's. With no phone classes, `html` as it is.
 */
export function phoneStyles(html: string): string {
  const found = new Set<string>();
  for (const [, value] of html.matchAll(/\sclass="([^"]*)"/g)) {
    for (const [name] of value!.matchAll(/\blv-p-[a-z]+\d+\b/g)) found.add(name);
  }
  const rules = [...found].toSorted().flatMap((name) => {
    const [, letters, number] = /^lv-p-([a-z]+)(\d+)$/.exec(name)!;
    const rule = RULES[letters!];
    return rule ? [`.${name}${rule(Number(number)).replaceAll(".c ", `.${name} `)}`] : [];
  });
  if (rules.length === 0) return html;
  const style = `<style type="text/css">@media only screen and (max-width:${PHONE_BREAKPOINT - 1}px){${rules.join("")}}</style>`;
  const head = html.indexOf("</head>");
  return head === -1 ? html : `${html.slice(0, head)}${style}${html.slice(head)}`;
}

/** Blocks whose padding is on the cell their class is on. */
const BLOCKS = new Set(["mj-text", "mj-button", "mj-image", "mj-divider", "mj-social"]);
/** Boxes and rows, whose padding is on the cell inside the `<div>` their class is on. */
const FRAMES = new Set(["mj-section", "mj-wrapper", "mj-column"]);

/**
 * `mjml` (a design placed in its Layout) with each tag of its body a phone changes marked with
 * its classes. The head is left alone: a class in `<mj-attributes>` would be every block's. A
 * design kept as designed on phones (`keep`, docs/adr/0109) is marked for its Texts' own phone
 * sizes only.
 */
export function phoneMjml(mjml: string, keep = false): string {
  const at = mjml.search(/<mj-body\b/);
  if (at === -1) return mjml;
  const head = mjml.slice(0, at);
  const base = layoutText(head);
  const defaults = layoutClasses(head);
  const body = mjml.slice(at);
  const social = keep
    ? body
    : body.replaceAll(
        /<mj-social\b([^>]*)>([\s\S]*?)<\/mj-social>/g,
        (whole, open: string, inside: string) => {
          const attributes = attributesOf(open);
          const icons = inside.match(/<mj-social-element\b/g)?.length ?? 0;
          const size = pixels(attributes["icon-size"]) ?? 20;
          const padding = pixels(attributes["inner-padding"]) ?? 4;
          // The row has the phone's width less its own side padding there (MJML's 25px unset).
          const [, right, , left] =
            attributes.padding === undefined
              ? [0, 25, 0, 25]
              : sides(attributes.padding).map(phoneSidePadding);
          const phone = phoneIconPadding(icons, size, padding, PHONE_WIDTH - left! - right!);
          if (phone === padding) return whole;
          const marked = inside.replaceAll(
            /<mj-social-element\b([^>]*?)(\/?)>/g,
            (tag, rest: string) =>
              withClasses(
                tag,
                attributesOf(rest),
                [`lv-p-i${phone}`],
                defaults("mj-social-element"),
              ),
          );
          return whole.replace(inside, () => marked);
        },
      );
  return (
    head +
    social.replaceAll(
      /<(mj-text|mj-button|mj-image|mj-divider|mj-social|mj-section|mj-wrapper|mj-column)(?=[\s/>])([^>]*?)(\/?)>/g,
      (tag, name: string, rest: string) => {
        const attributes = attributesOf(rest);
        const classes = [
          ...(keep ? [] : sideClasses(name, attributes)),
          ...(name === "mj-text" ? textClasses(attributes, base, keep) : []),
          ...(name === "mj-button" && !keep ? buttonClasses(attributes) : []),
        ];
        const own = (attributes["css-class"] ?? "")
          .split(/\s+/)
          .some((c) => c.startsWith(PHONE_OWN_CLASS));
        return classes.length > 0 || own
          ? withClasses(tag, attributes, classes, defaults(name))
          : tag;
      },
    )
  );
}

/**
 * The `css-class` a Layout gives each kind of tag in its `<mj-attributes>` (`mj-all`'s for every
 * kind): a tag given a class of its own here keeps it, since MJML then reads only the tag's.
 */
function layoutClasses(head: string): (name: string) => string | undefined {
  const defaults = /<mj-attributes>[\s\S]*?<\/mj-attributes>/.exec(head)?.[0] ?? "";
  const classes = new Map<string, string>();
  for (const [, name, rest] of defaults.matchAll(/<(mj-[\w-]+)\b([^>]*?)\/?>/g)) {
    const value = attributesOf(rest!)["css-class"];
    if (value !== undefined) classes.set(name!, value);
  }
  return (name) => classes.get(name) ?? classes.get("mj-all");
}

/** The Layout's text size and line height for `<mj-text>` (its `<mj-attributes>`), else MJML's. */
export function layoutText(mjml: string): { size: number; lineHeight?: number } {
  const defaults = /<mj-attributes>[\s\S]*?<\/mj-attributes>/.exec(mjml)?.[0] ?? "";
  const text = attributesOf(/<mj-text\b([^>]*)>/.exec(defaults)?.[1] ?? "");
  return { size: pixels(text["font-size"]) ?? 13, lineHeight: pixels(text["line-height"]) };
}

function sideClasses(name: string, attributes: Record<string, string>): string[] {
  const block = BLOCKS.has(name);
  if (!block && !FRAMES.has(name)) return [];
  // A column without padding of its own has no cell of its own to pad.
  if (name === "mj-column" && attributes.padding === undefined) return [];
  const [, right, , left] = sides(attributes.padding ?? "0px");
  const sideLeft = pixels(attributes["padding-left"]) ?? left;
  const sideRight = pixels(attributes["padding-right"]) ?? right;
  const prefix = block ? "lv-p-p" : "lv-p-s";
  const classes: string[] = [];
  if (phoneSidePadding(sideLeft) !== sideLeft)
    classes.push(`${prefix}l${phoneSidePadding(sideLeft)}`);
  if (phoneSidePadding(sideRight) !== sideRight) {
    classes.push(`${prefix}r${phoneSidePadding(sideRight)}`);
  }
  return classes;
}

function textClasses(
  attributes: Record<string, string>,
  base: { size: number; lineHeight?: number },
  keep: boolean,
): string[] {
  const size = pixels(attributes["font-size"]) ?? base.size;
  const lineHeight = pixels(attributes["line-height"]) ?? base.lineHeight;
  const ownClass = (attributes["css-class"] ?? "")
    .split(/\s+/)
    .find((name) => name.startsWith(PHONE_OWN_CLASS));
  const own = ownClass === undefined ? undefined : Number(ownClass.slice(PHONE_OWN_CLASS.length));
  const phone = own ?? (keep ? size : phoneTextSize(size));
  const classes: string[] = [];
  if (phone !== size) {
    classes.push(`lv-p-f${phone}`);
    if (lineHeight !== undefined) classes.push(`lv-p-l${phoneLineHeight(lineHeight, size, phone)}`);
  }
  return classes;
}

function buttonClasses(attributes: Record<string, string>): string[] {
  const size = pixels(attributes["font-size"]) ?? 13;
  return phoneTextSize(size) === size ? [] : [`lv-p-b${phoneTextSize(size)}`];
}

/**
 * `tag` with `classes` in its `css-class`, and a Text's own-size mark gone. They go before a
 * Box's corner class, which `clippedBoxes` reads last, and after the rest.
 */
function withClasses(
  tag: string,
  attributes: Record<string, string>,
  classes: readonly string[],
  /** The Layout's `css-class` for this kind of tag, which a class of its own would hide. */
  layoutClass?: string,
): string {
  const kept = (attributes["css-class"] ?? layoutClass ?? "")
    .split(/\s+/)
    .filter((c) => c !== "" && !c.startsWith(PHONE_OWN_CLASS));
  const clip = kept.filter((c) => c.startsWith("livery-clip-"));
  const all = [...kept.filter((c) => !c.startsWith("livery-clip-")), ...classes, ...clip];
  const without = tag.replace(/\scss-class="[^"]*"/, "");
  if (all.length === 0) return without;
  const end = without.endsWith("/>") ? -2 : -1;
  return `${without.slice(0, end).trimEnd()} css-class="${all.join(" ")}"${without.slice(end)}`;
}

function attributesOf(source: string): Record<string, string> {
  return Object.fromEntries(
    [...source.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name!, value!]),
  );
}

/** A size in pixels (`16px`), else undefined: a line height of `1.5` isn't one. */
function pixels(value: string | undefined): number | undefined {
  const match = value === undefined ? null : /^\s*(\d+(?:\.\d+)?)px\s*$/.exec(value);
  return match ? Number(match[1]) : undefined;
}

/** CSS `padding` as its four sides in pixels: top, right, bottom, left. */
function sides(padding: string): [number, number, number, number] {
  const [a = 0, b = a, c = a, d = b] = padding
    .trim()
    .split(/\s+/)
    .map((side) => Number.parseFloat(side) || 0);
  return [a, b, c, d];
}
