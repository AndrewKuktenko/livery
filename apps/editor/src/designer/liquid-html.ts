/**
 * A text Element's value as HTML: Element Slots hold HTML with Liquid in it, which the compile
 * pipeline renders as it is. Here it's read into a DOM for the rich-text editor and the canvas,
 * and written back without the browser's HTML serialization touching the Liquid: every
 * `{{ … }}` and `{% … %}` is swapped out before the browser parses the HTML (so a quote inside
 * one can't end an attribute) and comes back exactly as it was written. Nothing here knows
 * about React or Tiptap.
 */

/** Every Liquid output (`{{ … }}`) and tag (`{% … %}`). */
const LIQUID = /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g;
/** What stands for the Liquid numbered `n` while the browser parses: no HTML has these. */
const TOKEN = /(\d+)/g;

/** Between a variable's words and its sample in a chip's text: "First name · Ana". */
export const CHIP_SAMPLE = " · ";

/**
 * What a chip shows and says on hover, from its text ("First name · Ana", as `chipText` words
 * it): the sample, whole, as the email will read it ("Ana"), so the canvas shows how long the
 * email's words are; its words in the tooltip ("First name: example Ana"). With no sample, the
 * words in brackets ("[First name]").
 */
export function chipParts(text: string, source: string): { label: string; title: string } {
  const at = text.indexOf(CHIP_SAMPLE);
  if (at === -1) return { label: `[${text}]`, title: `${text}: ${source}` };
  const words = text.slice(0, at);
  const sample = text.slice(at + CHIP_SAMPLE.length);
  return { label: sample, title: `${words}: example ${sample}` };
}

/** A plain https URL the canvas can load: one with Liquid in it can't load until there's data. */
export const LOADABLE_URL = /^https:\/\/[^\s"'()\\{}<>]+$/;

/**
 * A link as it's stored, from what was typed in any link field: `stayline.example/hotel` gets
 * its `https://`; an email address its `mailto:`, with a subject after `?` if one was typed
 * (`ana@stayline.example?subject=Hi`); a phone number its `tel:`, as its digits (`+1 555 0100`,
 * `(772) 905-2100`). What already says how it's reached (`https://`, `http://`, `mailto:`,
 * `tel:`), a place in the email (`#top`) and a link that starts with personal info
 * (`{{ bookingUrl }}`) stay as typed. What `linkProblem` refuses is never stored: ask it first.
 */
export function asLink(typed: string): string {
  const link = typed.trim();
  if (link === "" || /^(\{\{|\{%|#)/.test(link)) return link;
  if (link.startsWith("//")) return `https:${link}`;
  if (/^(https?|mailto|tel|sms):/i.test(link) || /^[a-z][a-z0-9+.-]*:\/\//i.test(link)) return link;
  const mail = /^([^\s@/:?#]+@[^\s@/:?#]+\.[^\s@/:?#]+)(\?.*)?$/.exec(link);
  if (mail) return `mailto:${mail[1]!}${(mail[2] ?? "").replaceAll(" ", "%20")}`;
  const phone = phoneDigits(link);
  if (phone) return `tel:${phone}`;
  return `https://${link}`;
}

/**
 * A typed phone number as `tel:` takes it: its digits, with the `+` it started with. Only
 * digits, spaces, brackets, dots and hyphens, 6 to 15 digits, and not four dotted numbers (an
 * address like 192.168.1.1 is a place on the web).
 */
function phoneDigits(typed: string): string | undefined {
  if (!/^\+?[\d\s().-]+$/.test(typed) || /^\d{1,3}(\.\d{1,3}){3}$/.test(typed)) return undefined;
  const digits = typed.replaceAll(/\D/g, "");
  if (digits.length < 6 || digits.length > 15) return undefined;
  return `${typed.startsWith("+") ? "+" : ""}${digits}`;
}

/** What every link field says of something that can't be a link. */
export const NOT_A_LINK =
  "This can't be used as a link. Try a web address, an email address or a phone number.";

/**
 * Why what was typed in a link field can't be a link, if it can't: something that runs or holds
 * code (`javascript:`, `data:`, `vbscript:`), or a `scheme://` that isn't the web's (`ftp://`,
 * `file://`). Read as a browser reads it: capitals, a tab or line break inside the word, and
 * spaces before it don't hide it. Every link field asks this before it stores anything.
 */
export function linkProblem(typed: string): string | undefined {
  const link = typed.replaceAll(/[\t\n\r]/g, "").trim();
  if (/^(javascript|data|vbscript)\s*:/i.test(link)) return NOT_A_LINK;
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(link)?.[1];
  return scheme !== undefined && !/^https?$/i.test(scheme) ? NOT_A_LINK : undefined;
}

/**
 * An image's address as it's stored, from what was typed: `cdn.stayline.example/room.jpg` gets
 * its `https://`. Liquid, and what already has a scheme, stay as typed.
 */
export function asImageAddress(typed: string): string {
  const address = typed.trim();
  if (address === "" || /^(\{\{|\{%)/.test(address)) return address;
  if (address.startsWith("//")) return `https:${address}`;
  return /^[a-z][a-z0-9+.-]*:/i.test(address) ? address : `https://${address}`;
}

/** The elements a chip or marker for Liquid is, in a DOM read by `parseLiquidHtml`. */
export const LIQUID_OUTPUT = "span[data-liquid]";
export const LIQUID_TAG = "span[data-liquid-tag]";

/**
 * `value` parsed by the browser into an inert document's body, with each Liquid output in text
 * as `<span data-liquid="{{ … }}">` and each tag as `<span data-liquid-tag="{% … %}">`, and the
 * Liquid in attributes as written. Scripts don't run and images don't load in it.
 */
export function parseLiquidHtml(value: string): HTMLElement {
  const sources: string[] = [];
  const protectedHtml = value.replace(LIQUID, (liquid) => `${sources.push(liquid) - 1}`);
  const body = new DOMParser().parseFromString(
    `<!doctype html><html><body>${protectedHtml}</body></html>`,
    "text/html",
  ).body;
  const restore = (text: string) => text.replace(TOKEN, (_, n: string) => sources[Number(n)] ?? "");
  for (const element of body.querySelectorAll("*")) {
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.value.includes("\uE000")) {
        element.setAttribute(attribute.name, restore(attribute.value));
      }
    }
  }
  const walker = body.ownerDocument.createTreeWalker(
    body,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_COMMENT,
  );
  const texts: CharacterData[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as CharacterData);
  for (const text of texts) {
    if (!//.test(text.data)) continue;
    // Text that isn't HTML's (a comment, a script's) keeps its Liquid as text.
    if (
      text.nodeType === Node.COMMENT_NODE ||
      text.parentElement?.closest("script, style, textarea, title")
    ) {
      text.data = restore(text.data);
      continue;
    }
    const pieces = text.data.split(/(\d+)/);
    const nodes = pieces.flatMap((piece): Node[] => {
      const n = /^(\d+)$/.exec(piece)?.[1];
      if (n === undefined) return piece === "" ? [] : [body.ownerDocument.createTextNode(piece)];
      const source = sources[Number(n)] ?? "";
      const span = body.ownerDocument.createElement("span");
      span.setAttribute(source.startsWith("{%") ? "data-liquid-tag" : "data-liquid", source);
      span.textContent = source;
      return [span];
    });
    text.replaceWith(...nodes);
  }
  return body;
}

/**
 * What a chip or marker shows: the Liquid as the picker names it, spaced the usual way
 * (`{{guest.firstName}}` → `{{ guest.firstName }}`), on one line.
 */
export function liquidLabel(source: string): string {
  const inner = source
    .replace(/^\{[{%]-?\s*/, "")
    .replace(/\s*-?[}%]\}$/, "")
    .replace(/\s+/g, " ");
  return source.startsWith("{%") ? `{% ${inner} %}` : `{{ ${inner} }}`;
}

/**
 * Restores what the browser escaped inside each Liquid output of serialized HTML: Liquid reads
 * `{{ name | append: "&" }}` before any HTML parser, so it must stay as written.
 */
export function unescapeLiquid(html: string): string {
  return html.replace(/\{\{[\s\S]*?\}\}/g, (output) =>
    output
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&quot;", '"')
      .replaceAll("&#39;", "'")
      .replaceAll("&nbsp;", " ")
      .replaceAll("&amp;", "&"),
  );
}

/** Block-level elements, for where whitespace between them doesn't show. */
const BLOCKS = new Set([
  "P",
  "DIV",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "UL",
  "OL",
  "LI",
  "BLOCKQUOTE",
  "TABLE",
  "THEAD",
  "TBODY",
  "TFOOT",
  "TR",
  "TD",
  "TH",
  "HR",
  "PRE",
  "BODY",
]);

/** Tags that mean the same in an email: `<b>` and `<strong>` show alike. */
const SAME_AS: Readonly<Record<string, string>> = { B: "STRONG", I: "EM", STRIKE: "S", DEL: "S" };

/**
 * A canonical form of `value` for asking whether two values show the same in an email: the
 * same elements (`<b>` as `<strong>`), attributes in any order, the same style declarations,
 * whitespace that doesn't show dropped, a lone `<p>` at the top the same as its content, and an
 * `<li>` holding one `<p>` the same as one holding its content. The Liquid is compared as written.
 */
export function canonicalHtml(value: string): string {
  return canonicalNode(parseLiquidHtml(value), true);
}

function canonicalNode(node: Node, top = false): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapeHtml((node as Text).data.replace(/[ \t\n\r\f]+/g, " "));
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const element = node as HTMLElement;
  if (element.matches(LIQUID_OUTPUT)) return element.getAttribute("data-liquid") ?? "";
  if (element.matches(LIQUID_TAG)) return element.getAttribute("data-liquid-tag") ?? "";
  let children = [...element.childNodes];
  const blocks = children.some(
    (child) => child.nodeType === Node.ELEMENT_NODE && BLOCKS.has((child as Element).tagName),
  );
  if (blocks || BLOCKS.has(element.tagName)) {
    // Whitespace between blocks, and at a block's edges, doesn't show.
    children = children.filter(
      (child) => !(child.nodeType === Node.TEXT_NODE && (child as Text).data.trim() === ""),
    );
  }
  const onlyParagraph =
    children.length === 1 &&
    (children[0] as Element).tagName === "P" &&
    (children[0] as Element).attributes.length === 0;
  if ((top || element.tagName === "LI") && onlyParagraph) {
    children = [...children[0]!.childNodes];
  }
  let inner = children.map((child) => canonicalNode(child)).join("");
  if (BLOCKS.has(element.tagName)) inner = inner.replace(/^ | $/g, "");
  if (top) return inner;
  const tag = (SAME_AS[element.tagName] ?? element.tagName).toLowerCase();
  const attributes = [...element.attributes]
    .map(({ name, value }) => [name, name === "style" ? canonicalStyle(value) : value] as const)
    .filter(([name, value]) => !(name === "style" && value === ""))
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => ` ${name}="${escapeHtml(value)}"`)
    .join("");
  return element.tagName === "BR" || element.tagName === "IMG" || element.tagName === "HR"
    ? `<${tag}${attributes}>`
    : `<${tag}${attributes}>${inner}</${tag}>`;
}

/** Style declarations, each `property:value` trimmed and lower-cased, in order. */
export function styleDeclarations(style: string): [string, string][] {
  return style
    .split(";")
    .map((declaration) => {
      const colon = declaration.indexOf(":");
      return [
        declaration.slice(0, colon).trim().toLowerCase(),
        declaration.slice(colon + 1).trim(),
      ] as [string, string];
    })
    .filter(([property, value]) => property !== "" && value !== "");
}

function canonicalStyle(style: string): string {
  return styleDeclarations(style)
    .map(([property, value]) => `${property}:${value.replace(/\s+/g, " ").toLowerCase()}`)
    .toSorted()
    .join(";");
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Elements the canvas drops with what they hold: they'd run, load, take input or navigate. */
const DROPPED =
  "script, style, iframe, frame, frameset, object, embed, applet, form, input, button, select, textarea, option, link, meta, base, title, head, noscript, template, svg, math, video, audio, source, track, canvas, dialog";
/** Elements the canvas keeps; any other is replaced by what it holds. */
const KEPT = new Set([
  "P",
  "BR",
  "STRONG",
  "B",
  "EM",
  "I",
  "U",
  "S",
  "STRIKE",
  "DEL",
  "INS",
  "SUB",
  "SUP",
  "SMALL",
  "MARK",
  "SPAN",
  "DIV",
  "A",
  "UL",
  "OL",
  "LI",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "IMG",
  "TABLE",
  "THEAD",
  "TBODY",
  "TFOOT",
  "TR",
  "TD",
  "TH",
  "CAPTION",
  "COL",
  "COLGROUP",
  "BLOCKQUOTE",
  "HR",
  "CENTER",
  "FONT",
  "PRE",
  "CODE",
  "ABBR",
  "BIG",
]);
/** Attributes the canvas keeps; event handlers and every other one go. */
const KEPT_ATTRIBUTES = new Set([
  "style",
  "align",
  "valign",
  "width",
  "height",
  "colspan",
  "rowspan",
  "alt",
  "src",
  "title",
  "color",
  "dir",
  "border",
  "cellpadding",
  "cellspacing",
  "bgcolor",
]);
/** Style declarations that would load something, run something or leave the Element's box. */
const UNSAFE_STYLE = /url\s*\(|expression|@import|javascript:|behavior|binding|\{\{|\{%/i;
const UNSAFE_PROPERTIES = new Set([
  "position",
  "z-index",
  "inset",
  "top",
  "left",
  "right",
  "bottom",
]);

/**
 * A text Element's value as the canvas shows it: its HTML, without anything that runs, loads
 * (other than plain https images), takes input or navigates (links are styled text). Liquid
 * outputs are chips (`.liquid-chip`), Liquid tags small inert markers (`.liquid-tag`), and an
 * image whose URL has Liquid in it is a placeholder (`.email-image-placeholder`).
 */
export function canvasHtml(value: string, label?: (source: string) => string | undefined): string {
  const body = parseLiquidHtml(value);
  const document = body.ownerDocument;
  for (const element of body.querySelectorAll(DROPPED)) element.remove();
  for (const element of [...body.querySelectorAll("*")].toReversed()) {
    if (element.matches(LIQUID_OUTPUT) || element.matches(LIQUID_TAG)) {
      const tag = element.matches(LIQUID_TAG);
      const source = element.getAttribute(tag ? "data-liquid-tag" : "data-liquid") ?? "";
      const chip = document.createElement("span");
      chip.className = tag ? "liquid-tag" : "liquid-chip";
      const words = tag ? undefined : label?.(source);
      // The sample ("Ada"), its words in the tooltip ("First name: example Ada").
      const shown = words
        ? chipParts(words, source)
        : { label: liquidLabel(source), title: source };
      chip.title = shown.title;
      chip.textContent = shown.label;
      element.replaceWith(chip);
      continue;
    }
    if (!KEPT.has(element.tagName)) {
      element.replaceWith(...element.childNodes);
      continue;
    }
    // Where a link goes, said on hover: the canvas doesn't follow it.
    const href = element.tagName === "A" ? element.getAttribute("href") : null;
    for (const attribute of Array.from(element.attributes)) {
      if (!KEPT_ATTRIBUTES.has(attribute.name)) element.removeAttribute(attribute.name);
    }
    const style = element.getAttribute("style");
    if (style !== null) {
      const safe = styleDeclarations(style)
        .filter(([property, css]) => !UNSAFE_PROPERTIES.has(property) && !UNSAFE_STYLE.test(css))
        .map(([property, css]) => `${property}: ${css}`)
        .join("; ");
      if (safe) element.setAttribute("style", safe);
      else element.removeAttribute("style");
    }
    if (element.tagName === "IMG") {
      const src = element.getAttribute("src")?.trim() ?? "";
      if (!LOADABLE_URL.test(src)) {
        const placeholder = document.createElement("span");
        placeholder.className = "email-image-placeholder";
        placeholder.textContent = element.getAttribute("alt") || "Image";
        placeholder.title = src;
        element.replaceWith(placeholder);
      } else {
        element.setAttribute("referrerpolicy", "no-referrer");
      }
    }
    if (element.tagName === "A") {
      // Not a link on the canvas: a click there selects the Element.
      const link = document.createElement("span");
      link.className = "email-link";
      if (href) link.title = href;
      const linkStyle = element.getAttribute("style");
      if (linkStyle) link.setAttribute("style", linkStyle);
      link.append(...element.childNodes);
      element.replaceWith(link);
    }
  }
  return body.innerHTML;
}

/** Blocks a pasted alignment is kept on. */
const ALIGNED = new Set(["P", "H1", "H2", "H3", "H4", "H5", "H6"]);

/**
 * HTML pasted from Word, Google Docs or a web page, cut down to what the rich editor keeps:
 * bold, italic, underline and strikethrough written as styles (as Google Docs writes them)
 * become their tags, a paragraph's centre or right alignment stays, and every other style,
 * class, font, colour, size and Office or Docs wrapper goes. The editor's schema drops the rest.
 */
export function cleanPastedHtml(html: string): string {
  const body = new DOMParser().parseFromString(html, "text/html").body;
  const document = body.ownerDocument;
  for (const element of body.querySelectorAll(`${DROPPED}, o\\:p, xml`)) element.remove();
  const comments = document.createTreeWalker(body, NodeFilter.SHOW_COMMENT);
  const found: Node[] = [];
  while (comments.nextNode()) found.push(comments.currentNode);
  for (const comment of found) comment.parentNode?.removeChild(comment);

  for (const element of [...body.querySelectorAll("*")].toReversed()) {
    const style = new Map(styleDeclarations(element.getAttribute("style") ?? ""));
    const wrap = (tag: string) => {
      const inner = document.createElement(tag);
      inner.append(...element.childNodes);
      element.append(inner);
    };
    const weight = style.get("font-weight") ?? "";
    const boldTag = element.tagName === "B" || element.tagName === "STRONG";
    const bold = weight === "bold" || weight === "bolder" || Number(weight) >= 600;
    if (bold && !boldTag) wrap("strong");
    if (
      style.get("font-style") === "italic" &&
      element.tagName !== "I" &&
      element.tagName !== "EM"
    ) {
      wrap("em");
    }
    const decoration = `${style.get("text-decoration") ?? ""} ${style.get("text-decoration-line") ?? ""}`;
    if (/underline/.test(decoration) && element.tagName !== "U") wrap("u");
    if (/line-through/.test(decoration) && element.tagName !== "S") wrap("s");
    const align = style.get("text-align");
    const href = element.tagName === "A" ? element.getAttribute("href") : null;
    for (const attribute of Array.from(element.attributes)) element.removeAttribute(attribute.name);
    if (href) element.setAttribute("href", href);
    if (ALIGNED.has(element.tagName) && (align === "center" || align === "right")) {
      element.setAttribute("style", `text-align: ${align}`);
    }
    // Google Docs wraps everything in a <b style="font-weight:normal">: not bold at all.
    const notBold = boldTag && (weight === "normal" || (weight !== "" && Number(weight) < 600));
    if (notBold || element.tagName === "SPAN" || element.tagName === "FONT") {
      element.replaceWith(...element.childNodes);
    }
  }
  return body.innerHTML;
}
