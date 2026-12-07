/** The parts several pages are built from. Each is a Piece: HTML and its Markdown twin. */
import {
  action,
  actions,
  box,
  escapeHtml,
  h1,
  h2,
  inline,
  inlineMd,
  join,
  p,
  picture,
  plain,
  slug,
  visual,
  wrap,
  type Piece,
} from "./content.ts";
import {
  APP,
  FREE,
  GITHUB,
  LICENSE_NAME,
  LICENSE_URL,
  ONE_LINE,
  ORIGIN,
  SIGN_UP,
} from "./facts.ts";

/** The widths the painted bay is saved at, each as AVIF and WebP (backgrounds/PROVENANCE.md). */
const BAY_WIDTHS = [960, 1440, 1920, 2560];
const bayFiles = (format: "avif" | "webp") =>
  BAY_WIDTHS.map((width) => `/backgrounds/bay-${width}.${format} ${width}w`).join(", ");

/**
 * How wide the painting is drawn in each place it stands, for the browser to pick a file by
 * (styles.css sets these widths: `.paint-hero`, `.paint-band`, `.paint-foot`).
 * - `hero`: the home page's, behind its headline. It covers a box taller than it is wide on
 *   narrow windows, so it is drawn wider than the window there.
 * - `band`: the sky behind another page's head, drawn at least 1280px wide.
 * - `foot`: the water and rocks that end every page, drawn at least 1100px wide.
 *
 * A phone is told 480px in all three, less than it draws (about 600px for the hero, more for
 * the others): its dense screen then takes the 1440 file, or the 960 one at twice density, where
 * the true width would fetch one nearly twice the bytes for brushwork no eye can tell apart. And
 * since the three say the same on a phone, and the same file suits them on wider windows, a
 * page's band and its footer are one download.
 */
const PLACES = {
  hero: "(max-width: 640px) 480px, (max-width: 1200px) 1360px, 100vw",
  band: "(max-width: 640px) 480px, (max-width: 1280px) 1280px, 100vw",
  foot: "(max-width: 640px) 480px, (max-width: 1100px) 1100px, 100vw",
} as const;

/**
 * The painted bay with its lighthouse: one picture for the whole site and both themes (the dark
 * theme dims it in styles.css). It is in the page as a real picture, so the browser finds it
 * while reading the HTML and fetches it first where it is the page's first image; the one in the
 * footer waits until it is near.
 *
 * Where the lighthouse is in the picture (the hero, a page's band) the painting carries its
 * light too: in the dark theme the lamp is lit and, on the home page, its beam comes round
 * (styles.css, `.light`; site.js starts it). It is drawn with gradients in a box laid exactly
 * over the picture, so the lamp is on the lantern wherever the picture is cropped.
 */
export const painting = (place: keyof typeof PLACES): string => {
  const sizes = PLACES[place];
  const light =
    place === "foot"
      ? ""
      : `<div class="light"><i class="beam"></i><i class="glow"></i><i class="lamp"></i></div>`;
  return `<div class="paint paint-${place}" aria-hidden="true"><picture><source type="image/avif" srcset="${bayFiles("avif")}" sizes="${sizes}"><source type="image/webp" srcset="${bayFiles("webp")}" sizes="${sizes}"><img src="/backgrounds/bay-1440.webp" width="2560" height="1440" alt="" ${place === "foot" ? 'loading="lazy"' : 'fetchpriority="high"'} decoding="async"></picture>${light}</div>`;
};

/**
 * The top of a page that isn't the home page: its heading and what the page is about, on a band
 * of the painted bay's sky that fades into the page (styles.css), then what to do next, so
 * every page offers a way in from its first screen. `second` is the other thing to do: seeing
 * how Livery works, or the quickstart on the page that already says how.
 */
export const pageHead = (
  title: string,
  lead: string,
  options: { second?: [label: string, href: string]; more?: Piece[] } = {},
): Piece => {
  const [label, href] = options.second ?? ["See how it works", "/how-it-works/"];
  return wrap(
    "header",
    { class: "page-head banded" },
    visual(painting("band")),
    box(
      "inner",
      h1(title),
      p(lead, "lead"),
      actions(action("Start free", SIGN_UP), action(label, href, "secondary")),
      ...(options.more ?? []),
    ),
  );
};

/** HTML that is words alone: a paragraph, or a list that is words (plain, or ruled). */
const PROSE = /^<(p[ >]|ul>|ol>|ul class="ruled">)/;
/** Questions alone: they sit beside their heading too. */
const QUESTIONS = /^<div class="questions">/;

/**
 * A section of a page: a heading and one sentence under a hairline, then its content. Three
 * shapes, so a page isn't one skeleton repeated:
 * - by default the heading sits above its content;
 * - `split` puts the heading in a left column beside content that is words alone, or questions
 *   alone (anything else still sits below the heading);
 * - `across` keeps the content below, and sets the lead to the right of the heading, in the room
 *   a heading otherwise leaves empty.
 */
export function section(
  options: {
    title: string;
    lead?: string;
    id?: string;
    split?: boolean;
    across?: boolean;
    class?: string;
  },
  ...content: Piece[]
): Piece {
  const head = wrap(
    "div",
    { class: options.across && options.lead ? "section-head across" : "section-head" },
    h2(options.title, { id: options.id }),
    options.lead ? p(options.lead, "section-lead") : undefined,
  );
  const beside =
    options.split &&
    (content.every((piece) => PROSE.test(piece.html)) ||
      (content.length === 1 && QUESTIONS.test(content[0]!.html)));
  return wrap(
    "section",
    { class: options.class ? `section ${options.class}` : "section" },
    box(`inner${beside ? " beside" : ""}`, head, box("section-body", ...content)),
  );
}

/**
 * One thing done several ways (connecting each assistant): a row of tabs over one panel, the
 * first shown. `js` on the page is set before it paints, so the others are never seen to
 * close; without scripts there are no tabs and every panel shows under its name, as the
 * Markdown twin lists them. `label` names the row for a screen reader.
 */
export function tabs(label: string, items: { name: string; content: Piece[] }[]): Piece {
  const id = (kind: string, name: string) => `${kind}-${slug(label)}-${slug(name)}`;
  const list = items
    .map(
      (item, index) =>
        `<button type="button" role="tab" id="${id("tab", item.name)}" aria-controls="${id("panel", item.name)}" aria-selected="${index === 0}"${index === 0 ? "" : ' tabindex="-1"'}>${escapeHtml(item.name)}</button>`,
    )
    .join("");
  const panels = items.map((item, index) => {
    const inner = join(...item.content);
    return {
      html: `<div class="tab-panel${index === 0 ? " is-on" : ""}" role="tabpanel" id="${id("panel", item.name)}" aria-labelledby="${id("tab", item.name)}"><p class="tab-name"><strong>${escapeHtml(item.name)}</strong></p>${inner.html}</div>`,
      md: `**${item.name}**\n\n${inner.md}`,
    };
  });
  return {
    html: `<div class="tabs" data-tabs><div class="tab-list" role="tablist" aria-label="${escapeHtml(label)}">${list}</div>${panels.map((panel) => panel.html).join("")}</div>`,
    md: panels.map((panel) => panel.md).join("\n\n"),
  };
}

/**
 * Things described, each a name and a few sentences, in one of three shapes that read alike in
 * the Markdown twin:
 * - `grid` (the default): cells ruled apart by hairlines, three to a row, or two with
 *   `columns: 2`.
 * - `steps`: a numbered list, for things that happen in order.
 * - `list`: rows on the page, the name beside its sentences, for points that support what's
 *   above them.
 */
export const points = (
  items: [name: string, text: string][],
  options: {
    as?: "grid" | "steps" | "list";
    columns?: 2 | 3;
    // `ids` on a grid: each cell can be linked to, by its name's slug (the use cases).
    ids?: boolean;
  } = {},
): Piece => {
  const shape = options.as ?? "grid";
  // Mostly no ids: pages repeat point names ("Choose Livery when"); `ids` asks for them.
  const md = items.map(([name, text]) => `### ${inlineMd(name)}\n\n${inlineMd(text)}`).join("\n\n");
  if (shape === "list")
    return {
      html: `<dl class="terms">${items
        .map(([name, text]) => `<div><dt>${inline(name)}</dt><dd>${inline(text)}</dd></div>`)
        .join("")}</dl>`,
      md,
    };
  if (shape === "steps")
    return {
      html: `<ol class="numbered">${items
        .map(([name, text]) => `<li><h3>${inline(name)}</h3><p>${inline(text)}</p></li>`)
        .join("")}</ol>`,
      md,
    };
  return {
    html: `<div class="cells cells-${options.columns ?? 3}">${items
      .map(
        ([name, text]) =>
          `<div class="cell"${options.ids ? ` id="${slug(name)}"` : ""}><h3>${inline(name)}</h3><p>${inline(text)}</p></div>`,
      )
      .join("")}</div>`,
    md,
  };
};

/**
 * The steps of something done in order, each with room for more than a sentence (a code
 * sample): numbered down the page, because the order is the point.
 */
export const steps = (items: { name: string; text: string; more?: Piece }[]): Piece => ({
  html: `<ol class="steps">${items
    .map(
      (item) =>
        `<li><h3 id="${slug(item.name)}">${inline(item.name)}</h3><p>${inline(item.text)}</p>${item.more?.html ?? ""}</li>`,
    )
    .join("")}</ol>`,
  md: items
    .map(
      (item) =>
        `### ${inlineMd(item.name)}\n\n${inlineMd(item.text)}${item.more?.md ? `\n\n${item.more.md}` : ""}`,
    )
    .join("\n\n"),
});

export interface Question {
  question: string;
  /** Paragraphs, with inline marks. */
  answer: string[];
}

/**
 * Questions and answers: rows ruled apart, each a disclosure a person opens. The answers are
 * in the page all along, for crawlers, find-in-page (which opens the row) and the twin; a link
 * to a question's id opens it (site.js).
 */
export const questions = (items: Question[]): Piece => ({
  html: `<div class="questions">${items
    .map(
      (item) =>
        `<details class="question"><summary><h3 id="${slug(item.question)}">${inline(item.question)}</h3></summary><div class="answer">${item.answer.map((text) => `<p>${inline(text)}</p>`).join("")}</div></details>`,
    )
    .join("")}</div>`,
  md: items
    .map((item) => `### ${inlineMd(item.question)}\n\n${item.answer.map(inlineMd).join("\n\n")}`)
    .join("\n\n"),
});

/** The same questions as schema.org's FAQPage, for a page's structured data. */
export const faqThing = (items: Question[]) => ({
  "@type": "FAQPage",
  mainEntity: items.map((item) => ({
    "@type": "Question",
    name: plain(item.question),
    acceptedAnswer: { "@type": "Answer", text: item.answer.map(plain).join(" ") },
  })),
});

/** Livery as schema.org's software, free and open source: the same on every page that has it. */
export const softwareThing = () => ({
  "@type": "SoftwareApplication",
  "@id": `${ORIGIN}/#software`,
  name: "Livery",
  url: `${ORIGIN}/`,
  applicationCategory: "BusinessApplication",
  applicationSubCategory: "Transactional email",
  operatingSystem: "Web",
  description: ONE_LINE,
  image: `${ORIGIN}/og.png`,
  installUrl: APP,
  publisher: { "@id": `${ORIGIN}/#organization` },
  featureList: [
    "Block email editor with Starters",
    "A Workspace for each business, with its own Brand settings, people and keys",
    "Common emails and Locked blocks",
    "Drafts, publish checks, Versions and rollback",
    "Sending by API through Amazon SES, SendGrid, Mailgun, Resend or SMTP",
    "SDK that renders in your own process",
    "MCP server for AI assistants",
  ],
  isAccessibleForFree: true,
  license: LICENSE_URL,
  codeRepository: GITHUB,
  offers: {
    "@type": "Offer",
    name: "Free",
    price: "0",
    priceCurrency: "USD",
    category: "free",
    description: `Hosted: up to ${FREE.workspaces} Workspaces, ${FREE.emailsPerWorkspace} emails in each, unlimited editors. Self-hosted (${LICENSE_NAME}): no limits.`,
    url: `${ORIGIN}/pricing/`,
  },
});

/**
 * The close crops of the dashboard (shots/PROVENANCE.md): each saved at 480, at its full width
 * (as cropped from the 1600-wide capture) and for a phone, light and dark.
 */
export const CROPS = {
  "tour-blocks": { width: 1216, height: 760 },
  "tour-brand-colours": { width: 640, height: 400 },
  "tour-publish": { width: 1280, height: 800 },
} as const;
export type Crop = keyof typeof CROPS;

/** A screenshot of the dashboard, as a window. Each is saved at three widths, 1.6 times as wide as tall. */
export const shot = (
  name: string,
  alt: string,
  // `first` is for the one a visitor sees without scrolling: it is fetched at once.
  // `widths` for a close crop saved at other sizes (the home page's tour, shots/PROVENANCE.md).
  // `dialog`: a dialog cropped to its own edge, shown near its own size, not stretched to the row.
  options: {
    first?: boolean;
    sizes?: string;
    widths?: number[];
    ratio?: number;
    dialog?: boolean;
  } = {},
): Piece =>
  wrap(
    "div",
    { class: options.dialog ? "shot shot-dialog" : "shot" },
    picture(name, alt, {
      widths: options.widths ?? [800, 1200, 1600],
      ratio: options.ratio ?? 1.6,
      sizes: options.sizes ?? "(min-width: 1240px) 1200px, calc(100vw - 32px)",
      eager: options.first,
      themed: true,
    }),
  );

/**
 * A way to have Livery, as a card: its name, who it's for, its price, what it holds and the
 * one thing to do. The pricing page sets the hosted service and self-hosting side by side.
 */
export const planCard = (plan: {
  id: string;
  name: string;
  who: string;
  price: string;
  priceNote: string;
  holds: readonly string[];
  action: [label: string, href: string, kind: "primary" | "secondary"];
}): Piece => ({
  html: `<div class="card plan plan-${plan.id}">
  <h3 id="${plan.id}">${escapeHtml(plan.name)}</h3>
  <p class="plan-who">${inline(plan.who)}</p>
  <p class="plan-price"><strong>${escapeHtml(plan.price)}</strong><span>${escapeHtml(plan.priceNote)}</span></p>
  <ul class="plan-holds">${plan.holds.map((line) => `<li>${inline(line)}</li>`).join("")}</ul>
  <a class="action action-${plan.action[2]} action-small" href="${escapeHtml(plan.action[1])}"${/^https?:/.test(plan.action[1]) && !plan.action[1].startsWith(APP) ? ' rel="noopener"' : ""}>${escapeHtml(plan.action[0])}</a>
</div>`,
  md: `### ${plan.name}\n\n${inlineMd(plan.who)} ${plan.price}, ${plan.priceNote}.\n\n${plan.holds.map((line) => `- ${inlineMd(line)}`).join("\n")}\n\n[${plan.action[0]}](${plan.action[1]})`,
});

/** The GitHub mark (GitHub's Octocat silhouette), in the text's colour. */
export const GITHUB_MARK = `<svg class="github-mark" viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>`;

/** A star, drawn: the site's faces don't hold the ★ character. */
const STAR = `<svg class="star" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M8 .8l2.2 4.6 5 .7-3.6 3.5.9 5L8 12.2l-4.5 2.4.9-5L.8 6.1l5-.7z"/></svg>`;

/** The small ask a page ends on: star the repository. */
export const starAsk = (): Piece => ({
  html: `<aside class="star-ask"><p>Like Livery? It's free and open source. <a href="${GITHUB}" rel="noopener">${GITHUB_MARK}<span>Star it on GitHub</span>${STAR}</a></p></aside>`,
  md: `Like Livery? It's free and open source. [Star it on GitHub](${GITHUB}).`,
});

/** The last thing on a page: what to do next. */
export const closing = (
  title: string,
  text: string,
  // The second thing to do: the quickstart for developers' pages, another page for buyers'.
  second: [label: string, href: string] = ["Read the quickstart", "/docs/"],
): Piece =>
  wrap(
    "section",
    { class: "closing" },
    box(
      "inner",
      h2(title),
      p(text),
      actions(action("Start free", SIGN_UP), action(second[0], second[1], "secondary")),
    ),
  );
