/**
 * What a page is made of. Every piece is written once and has two renderings: the HTML people
 * see, and the Markdown twin assistants and crawlers read (`/features.md`, llms-full.txt). Text
 * is written with Markdown's inline marks: `code`, **strong** and [links](/pricing/).
 */
import { ORIGIN } from "./facts.ts";

export interface Piece {
  html: string;
  md: string;
}

export const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** Elements whose words are shown as typed: code, and what isn't text at all. */
const AS_TYPED = /^<(\/?)(code|pre|script|style|textarea|svg)\b/;
/** Elements inside a sentence: the words before one are still the words before what follows it. */
const IN_SENTENCE = /^<\/?(a|strong|em|b|i|span|mark|small|time)\b/;

/**
 * A page's HTML with typographer's quotes: `customers'` reads `customers’` and `"so"` reads
 * `“so”`, in headings and prose alike. Only text between tags is touched, and none of it inside
 * code: attributes, code samples, the Markdown twins and structured data keep the straight
 * marks they were typed with.
 */
export function typographic(html: string): string {
  let typed = 0;
  // The character before the one in hand, across inline tags: "" at the start of a block.
  let before = "";
  return html
    .split(/(<[^>]+>)/)
    .map((part) => {
      if (part.startsWith("<")) {
        const tag = AS_TYPED.exec(part);
        if (tag) {
          typed = Math.max(0, typed + (tag[1] ? -1 : 1));
          // What follows a piece of code follows a word.
          before = "x";
        } else if (!IN_SENTENCE.test(part)) before = "";
        return part;
      }
      if (typed > 0 || part === "") return part;
      const text = part.replace(/&#39;/g, "'").replace(/&quot;/g, '"');
      let out = "";
      for (let index = 0; index < text.length; index++) {
        const character = text[index]!;
        const opens = before === "" || /[\s([{“‘—–/-]/.test(before);
        if (character === '"') out += opens ? "“" : "”";
        else if (character === "'")
          out += opens && /[\p{L}\p{N}]/u.test(text[index + 1] ?? "") ? "‘" : "’";
        else out += character;
        before = character;
      }
      return out;
    })
    .join("");
}

/** A site path as a full address, for the Markdown twins and the metadata. */
export const absolute = (href: string): string => (href.startsWith("/") ? ORIGIN + href : href);

const EXTERNAL = /^https?:/;

/** Inline Markdown as HTML: code first, so marks inside it stay as typed. */
export function inline(text: string): string {
  // Links first, so a label that is code (`[`liverymail`](…)`) is still a link.
  return text
    .split(/(\[(?:`[^`]*`|[^\]`])+\]\([^)\s]+\))/)
    .map((part) => {
      const link = /^\[((?:`[^`]*`|[^\]`])+)\]\(([^)\s]+)\)$/.exec(part);
      if (!link) return marks(part);
      const [, label, href] = link as unknown as [string, string, string];
      return `<a href="${escapeHtml(href)}"${EXTERNAL.test(href) ? ' rel="noopener"' : ""}>${marks(label)}</a>`;
    })
    .join("");
}

/**
 * Code in a sentence or a table cell, escaped. How it may break (styles.css): over 28
 * characters, or an address or a piece of JSON, it is `long` and breaks where it must; over 20,
 * `mid`, which may break in a table cell; anything shorter stays one piece.
 */
export const inlineCode = (text: string): string => {
  const kind =
    text.length > 28 || text.includes("://") || text.includes("{")
      ? "long"
      : text.length > 20
        ? "mid"
        : undefined;
  return `<code${kind ? ` class="${kind}"` : ""}>${escapeHtml(text)}</code>`;
};

/** Code and strong, in text that holds no link. */
const marks = (text: string): string =>
  text
    .split(/(`[^`]+`)/)
    .map((part) =>
      part.startsWith("`") && part.endsWith("`") && part.length > 2
        ? inlineCode(part.slice(1, -1))
        : escapeHtml(part).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>"),
    )
    .join("");

/** The same text for a Markdown twin: site paths become full addresses. */
export const inlineMd = (text: string): string =>
  text.replace(/\]\((\/[^)\s]*)\)/g, (_, href: string) => `](${absolute(href)})`);

/** The text alone, for attributes and structured data. */
export const plain = (text: string): string =>
  text
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1");

/** A heading's id: its words in lowercase, as GitHub makes them, so the READMEs' anchors hold. */
export const slug = (heading: string): string =>
  plain(heading)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");

const attrs = (values: Record<string, string | undefined>): string =>
  Object.entries(values)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => ` ${name}="${value}"`)
    .join("");

const heading =
  (level: 1 | 2 | 3) =>
  (text: string, options: { id?: string; class?: string } = {}): Piece => ({
    html: `<h${level}${attrs({ id: options.id ?? (level === 1 ? undefined : slug(text)), class: options.class })}>${inline(text)}</h${level}>`,
    md: `${"#".repeat(level)} ${inlineMd(text)}`,
  });

export const h1 = heading(1);
export const h2 = heading(2);
export const h3 = heading(3);

export const p = (text: string, className?: string): Piece => ({
  html: `<p${attrs({ class: className })}>${inline(text)}</p>`,
  md: inlineMd(text),
});

export const list = (
  items: string[],
  options: { ordered?: boolean; class?: string } = {},
): Piece => {
  const tag = options.ordered ? "ol" : "ul";
  return {
    html: `<${tag}${attrs({ class: options.class })}>${items.map((item) => `<li>${inline(item)}</li>`).join("")}</${tag}>`,
    md: items
      .map((item, index) => `${options.ordered ? `${index + 1}.` : "-"} ${inlineMd(item)}`)
      .join("\n"),
  };
};

/** A code sample. `label` says what it is (a file name, "Terminal"), above the code. */
export const code = (language: string, source: string, label?: string): Piece => ({
  html: `<figure class="code">${label ? `<figcaption>${escapeHtml(label)}</figcaption>` : ""}<pre tabindex="0"><code class="language-${language}">${escapeHtml(source.trim())}</code></pre></figure>`,
  md: `${label ? `${label}:\n\n` : ""}\`\`\`${language}\n${source.trim()}\n\`\`\``,
});

/**
 * A table. With the class `stack`, for cells of sentences, a phone shows each row as a block
 * with its cells one under another, each under its column's name (`data-label`).
 */
export const table = (head: string[], rows: string[][], className?: string): Piece => ({
  html: `<div class="table-scroll"><table${attrs({ class: className })}><thead><tr>${head.map((cell) => `<th scope="col">${inline(cell)}</th>`).join("")}</tr></thead><tbody>${rows
    .map(
      (row) =>
        `<tr>${row.map((cell, index) => (index === 0 ? `<th scope="row">${inline(cell)}</th>` : `<td${attrs({ "data-label": escapeHtml(plain(head[index] ?? "")) })}>${inline(cell)}</td>`)).join("")}</tr>`,
    )
    .join("")}</tbody></table></div>`,
  md: [head, head.map(() => "---"), ...rows]
    .map((row) => `| ${row.map((cell) => inlineMd(cell).replace(/\|/g, "\\|")).join(" | ")} |`)
    .join("\n"),
});

/** Pieces one after another. */
export const join = (...pieces: (Piece | false | undefined)[]): Piece => {
  const kept = pieces.filter((piece): piece is Piece => Boolean(piece));
  return {
    html: kept.map((piece) => piece.html).join("\n"),
    md: kept
      .map((piece) => piece.md)
      .filter((md) => md !== "")
      .join("\n\n"),
  };
};

/** Pieces inside an element: the HTML is wrapped, the Markdown is left as it reads. */
export const wrap = (
  tag: string,
  attributes: Record<string, string | undefined>,
  ...pieces: (Piece | false | undefined)[]
): Piece => {
  const inner = join(...pieces);
  return { html: `<${tag}${attrs(attributes)}>${inner.html}</${tag}>`, md: inner.md };
};

/** `<div class="…">` around pieces. */
export const box = (className: string, ...pieces: (Piece | false | undefined)[]): Piece =>
  wrap("div", { class: className }, ...pieces);

/** Something to look at with nothing to read: it has no place in the Markdown twin. */
export const visual = (html: string): Piece => ({ html, md: "" });

/**
 * A screenshot in `/shots/`, saved at several widths (`name-800.webp`, …) so a phone fetches a
 * small one. `sizes` says how wide it is shown. The twin keeps the picture and what it shows.
 */
export const picture = (
  name: string,
  alt: string,
  options: {
    widths: number[];
    ratio: number;
    sizes: string;
    eager?: boolean;
    /** Also saved as `name-light-…`: the light theme shows that one (styles.css). */
    themed?: boolean;
  },
): Piece => {
  const largest = options.widths.at(-1)!;
  const one = (base: string, className: string | undefined, eager: boolean) => {
    const file = (width: number) => `/shots/${base}-${width}.webp`;
    // A phone gets a closer crop (`name-phone.webp`, 800 wide): one panel, at a size to read.
    return `<picture${attrs({ class: className })}><source${attrs({
      media: "(max-width: 640px)",
      srcset: `/shots/${base}-phone.webp`,
      width: "800",
      height: String(Math.round(800 / options.ratio)),
    })}><img${attrs({
      src: file(largest),
      srcset: options.widths.map((width) => `${file(width)} ${width}w`).join(", "),
      sizes: options.sizes,
      alt: escapeHtml(alt),
      width: String(largest),
      height: String(Math.round(largest / options.ratio)),
      // A themed picture is always lazy: the hidden theme's isn't displayed, so the browser
      // never fetches it, where an eager one would be fetched hidden or not. The one a visitor
      // sees first is still asked for ahead of the rest.
      loading: eager && !themed ? "eager" : "lazy",
      fetchpriority: eager ? "high" : undefined,
      decoding: "async",
    })}></picture>`;
  };
  const themed = Boolean(options.themed);
  return {
    html: themed
      ? one(name, "in-dark", Boolean(options.eager)) +
        one(`${name}-light`, "in-light", Boolean(options.eager))
      : one(name, undefined, Boolean(options.eager)),
    md: `![${alt}](${absolute(`/shots/${name}-${largest}.webp`)})`,
  };
};

/** A link styled as a button, or as a quiet link with `kind: "quiet"`. */
export const action = (
  label: string,
  href: string,
  kind: "primary" | "secondary" | "quiet" = "primary",
): Piece => ({
  html: `<a class="action action-${kind}" href="${href}">${escapeHtml(label)}</a>`,
  md: `[${label}](${absolute(href)})`,
});

/** Actions side by side. */
export const actions = (...items: Piece[]): Piece => ({
  html: `<p class="actions">${items.map((item) => item.html).join("")}</p>`,
  md: items.map((item) => item.md).join(" · "),
});
