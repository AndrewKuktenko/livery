/**
 * The email's frame around the body, as the Layout draws it: what comes before `{{ slot.body }}`
 * (the logo, a header image) and after it (the footer and its lines), read from the Layout's MJML
 * with the level's Theme and Shared Slots put in. The canvas draws it dimmed above and below the
 * blocks, so the design area matches the email. It's for drawing, never for sending: it reads
 * images and texts only, and the simplest Liquid (`{% if theme.logoUrl != "" %}`); the sent email
 * (the designer's Inbox view) is compiled by the API.
 */

/** One piece of the frame: an image or a line of text, with the look the Layout gives it. */
export type FrameItem =
  | {
      kind: "image";
      src: string;
      alt: string;
      width?: string;
      align: "left" | "center" | "right";
    }
  | {
      kind: "text";
      /** The text's HTML, for `canvasHtml` (nothing in it runs or loads). */
      html: string;
      fontSize?: string;
      color?: string;
      align: "left" | "center" | "right";
    };

export interface EmailFrameParts {
  /** The body section's top border, as CSS ("4px solid #0f766e"). */
  borderTop?: string;
  /** In the body's section, above the blocks: the logo and header image. */
  header: FrameItem[];
  /** In the body's section, below the blocks. */
  belowBody: FrameItem[];
  /** After the body's section: the footer and its lines. */
  footer: FrameItem[];
}

const BODY_SLOT = /\{\{-?\s*slot\.body\s*-?\}\}/;
/** An MJML tag, or a Liquid `{% if %}` / `{% endif %}`, in the order they're written. */
const TOKEN =
  /<(\/?)(mj-[a-z-]+)\b((?:"[^"]*"|'[^']*'|[^'">])*)>|\{%-?\s*(if|unless|endif|endunless|else)\b([^%]*)-?%\}/g;
const ATTRIBUTE = /([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const OUTPUT = /\{\{-?\s*([a-z]+)\.([A-Za-z_][\w]*)\s*-?\}\}/g;
/** `theme.logoUrl != ""`, `theme.logoUrl`, `slot.legal != blank`: what an `{% if %}` here can test. */
const CONDITION = /^\s*([a-z]+)\.([A-Za-z_]\w*)\s*(?:(!=|==)\s*(""|''|blank|empty))?\s*$/;

/** Where the frame's Liquid reads its values: the level's Theme and Shared Slots. */
export interface FrameValues {
  theme: Readonly<Record<string, string | undefined>>;
  /** The Shared Slots' text in the locale shown (`{{ slot.<name> }}`). */
  slots: Readonly<Record<string, string | undefined>>;
}

/** The frame the Layout `mjml` draws around the body, or undefined when it has no `{{ slot.body }}`. */
export function emailFrame(mjml: string, values: FrameValues): EmailFrameParts | undefined {
  const at = mjml.search(BODY_SLOT);
  if (at === -1) return undefined;
  const lookup = (scope: string, name: string): string =>
    (scope === "theme" ? values.theme[name] : scope === "slot" ? values.slots[name] : "") ?? "";
  // The Theme's and Shared Slots' values put in; any other Liquid stays, a chip on the canvas.
  const fill = (text: string) =>
    text.replace(OUTPUT, (output: string, scope: string, name: string) =>
      scope === "theme" || scope === "slot" ? lookup(scope, name) : output,
    );

  const frame: EmailFrameParts = { header: [], belowBody: [], footer: [] };
  // Whether what's read now shows: one entry per open `{% if %}`.
  const shows: boolean[] = [];
  const shown = () => shows.every(Boolean);
  const open: string[] = [];
  /** How deep the body's section is in `open`, once the body has been passed; -1 before. */
  let bodySectionDepth = -1;
  let passedBody = false;
  let bodySectionClosed = false;
  let textOpen: { attributes: Record<string, string>; from: number } | undefined;

  for (const match of mjml.matchAll(TOKEN)) {
    const index = match.index;
    if (!passedBody && index > at) {
      passedBody = true;
      bodySectionDepth = open.lastIndexOf("mj-section");
      // The body's own `<mj-text>`: not a piece of the frame.
      textOpen = undefined;
    }
    const [, closing, name, rest = "", liquid, condition = ""] = match;
    if (liquid) {
      if (liquid === "if" || liquid === "unless") {
        const holds = test(condition, lookup);
        shows.push(liquid === "if" ? holds : !holds);
      } else if (liquid === "else") {
        shows.push(!shows.pop());
      } else shows.pop();
      continue;
    }
    if (!name) continue;
    if (closing) {
      if (name === "mj-text" && textOpen) {
        const html = fill(mjml.slice(textOpen.from, index)).trim();
        if (html && shown()) place(textItem(html, textOpen.attributes));
        textOpen = undefined;
      }
      const depth = open.lastIndexOf(name);
      if (depth !== -1) open.length = depth;
      if (passedBody && name === "mj-section" && depth === bodySectionDepth) {
        bodySectionClosed = true;
      }
      continue;
    }
    const attributes: Record<string, string> = {};
    for (const [, key = "", double, single] of rest.matchAll(ATTRIBUTE)) {
      attributes[key] = fill(double ?? single ?? "");
    }
    if (name === "mj-section" && !passedBody) {
      // The section the body is in sets the top border; an earlier one's is replaced.
      frame.borderTop = attributes["border-top"]?.trim() || undefined;
    }
    const selfClosing = rest.trimEnd().endsWith("/");
    if (name === "mj-image" && shown()) {
      const src = attributes["src"]?.trim() ?? "";
      if (src) {
        place({
          kind: "image",
          src,
          alt: attributes["alt"] ?? "",
          width: attributes["width"],
          align: alignOf(attributes["align"], "center"),
        });
      }
    }
    if (name === "mj-text" && !selfClosing)
      textOpen = { attributes, from: index + match[0].length };
    if (!selfClosing && name !== "mj-image") open.push(name);
  }
  return frame;

  function place(item: FrameItem) {
    if (!passedBody) frame.header.push(item);
    else if (!bodySectionClosed && bodySectionDepth !== -1) frame.belowBody.push(item);
    else frame.footer.push(item);
  }
}

function test(condition: string, lookup: (scope: string, name: string) => string): boolean {
  const parts = CONDITION.exec(condition);
  // A test it can't read: drawn, as most Layouts show what they test for.
  if (!parts) return true;
  const [, scope = "", name = "", operator] = parts;
  const empty = lookup(scope, name).trim() === "";
  if (operator === "==") return empty;
  return !empty;
}

function alignOf(raw: string | undefined, fallback: "left" | "center" | "right") {
  return raw === "left" || raw === "center" || raw === "right" ? raw : fallback;
}

function textItem(html: string, attributes: Record<string, string>): FrameItem {
  return {
    kind: "text",
    html,
    fontSize: attributes["font-size"],
    color: attributes["color"],
    align: alignOf(attributes["align"], "left"),
  };
}
