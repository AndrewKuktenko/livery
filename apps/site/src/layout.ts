/** The page around a page's content: the head search engines read, the header and the footer. */
import { absolute, escapeHtml, typographic, type Piece } from "./content.ts";
import {
  FOUNDER,
  FOUNDER_LINKEDIN,
  GITHUB,
  GITHUB_SPONSORS,
  NPM,
  ONE_LINE,
  ORIGIN,
  SIGN_IN,
  SIGN_UP,
  SUPPORT_EMAIL,
} from "./facts.ts";
import { GITHUB_MARK, painting, starAsk } from "./parts.ts";

export interface Page {
  /** Its address on the site, ending in a slash: `/features/`. */
  path: string;
  /** The `<title>`: what a search result shows. */
  title: string;
  description: string;
  body: Piece;
  /** Structured data of its own (schema.org things), beside the site's. */
  things?: object[];
  /** Where it sits under the home page, for breadcrumbs: `["Documentation", "/docs/"]` pairs. */
  trail?: [name: string, path: string][];
  /** The home page holds the demo; a documentation page is an article to search engines. */
  kind?: "home" | "docs";
  /** The files of the repository its words come from: their last change dates the page. */
  sources?: string[];
  /** The day it last changed (`2026-11-15`), which `buildSite` reads from its sources. */
  updated?: string;
}

export interface Shell {
  /** The stylesheet itself, small enough to sit in the head of every page. */
  styles: string;
  /** The script's address: the motion every page has, and the home page's demo. */
  script: string;
  /**
   * The address of the stylesheet that holds the site's faces (site.ts). It is linked, not set
   * in the page, so it is fetched once and kept; and a linked stylesheet holds the first paint
   * until it is in, so no page is ever shown without its faces.
   */
  fonts: string;
}

/** Whether a page is one people land on: the not-found page isn't, and has no twin. */
const listed = (page: Page): boolean => page.path.endsWith("/");

/** A page's Markdown twin: `/features/` reads as `/features.md`. */
export const twinPath = (path: string): string =>
  path === "/" ? "/index.md" : `${path.slice(0, -1)}.md`;

/** `2026-11-15` as people write it: 15 November 2026. */
export const longDate = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

const NAV: [label: string, path: string][] = [
  ["Features", "/features/"],
  ["AI", "/ai/"],
  ["How it works", "/how-it-works/"],
  ["Use cases", "/use-cases/"],
  ["Pricing", "/pricing/"],
  ["Docs", "/docs/"],
];

/**
 * Livery's mark: three bands in its three colours on a dark tile. The owner tried a redrawn mark
 * (a lighthouse's lamp) on 2026-11-17 and asked for this one back the same day.
 */
export const MARK = `<svg class="mark" aria-hidden="true" viewBox="0 0 20 20" width="24" height="24"><rect width="20" height="20" rx="5" fill="#1c2330"/><path d="M3 15 L9 5 h3 L6 15 Z" fill="#5b7fe8"/><path d="M8 15 L14 5 h2 L10 15 Z" fill="#2bb3c4"/><path d="M12 15 L17 6.7 V10 L15 15 Z" fill="#c176d6"/></svg>`;

const SHARE_IMAGE = `${ORIGIN}/og.png`;
const SHARE_IMAGE_ALT = "Livery: your customers' emails, in their brand. Edited by them.";

const ORGANIZATION = {
  "@type": "Organization",
  "@id": `${ORIGIN}/#organization`,
  name: "Livery",
  url: `${ORIGIN}/`,
  description: ONE_LINE,
  logo: { "@type": "ImageObject", url: `${ORIGIN}/icon-512.png`, width: 512, height: 512 },
  email: SUPPORT_EMAIL,
  founder: { "@type": "Person", name: FOUNDER, sameAs: [FOUNDER_LINKEDIN] },
  sameAs: [GITHUB, `${NPM}/liverymail`],
};

const WEBSITE = {
  "@type": "WebSite",
  "@id": `${ORIGIN}/#website`,
  name: "Livery",
  url: `${ORIGIN}/`,
  publisher: { "@id": `${ORIGIN}/#organization` },
  inLanguage: "en",
};

/**
 * What every page is about: Livery, by the id of the software the home and pricing pages
 * describe in full. It is named here and given no type, so a page that only mentions it reads
 * on its own, and isn't taken for a second, incomplete description of the software.
 */
const SOFTWARE = { "@id": `${ORIGIN}/#software`, name: "Livery", url: `${ORIGIN}/` };

const breadcrumbs = (page: Page) => ({
  "@type": "BreadcrumbList",
  "@id": `${absolute(page.path)}#breadcrumb`,
  itemListElement: [["Livery", "/"] as [string, string], ...(page.trail ?? [])].map(
    ([name, path], index) => ({
      "@type": "ListItem",
      position: index + 1,
      name,
      item: absolute(path),
    }),
  ),
});

/** A documentation page as schema.org's article. */
const article = (page: Page) => {
  const url = absolute(page.path);
  return {
    "@type": "TechArticle",
    "@id": `${url}#article`,
    headline: page.title.replace(/ \| Livery.*$/, ""),
    description: page.description,
    url,
    mainEntityOfPage: { "@id": `${url}#page` },
    isPartOf: { "@id": `${ORIGIN}/#website` },
    about: SOFTWARE,
    author: { "@id": `${ORIGIN}/#organization` },
    publisher: { "@id": `${ORIGIN}/#organization` },
    image: SHARE_IMAGE,
    inLanguage: "en",
    // No datePublished: the day a page was first written isn't recorded, and one that moved
    // with every edit would be untrue.
    ...(page.updated ? { dateModified: page.updated } : {}),
  };
};

/** The site's things and the page's own, as one graph. The not-found page has only the site's. */
function structuredData(page: Page): string {
  const url = absolute(page.path);
  const graph = listed(page)
    ? [
        ORGANIZATION,
        WEBSITE,
        {
          "@type": "WebPage",
          "@id": `${url}#page`,
          url,
          name: page.title,
          description: page.description,
          isPartOf: { "@id": `${ORIGIN}/#website` },
          about: SOFTWARE,
          primaryImageOfPage: {
            "@type": "ImageObject",
            url: SHARE_IMAGE,
            width: 1200,
            height: 630,
          },
          inLanguage: "en",
          ...(page.updated ? { dateModified: page.updated } : {}),
          ...(page.path === "/" ? {} : { breadcrumb: { "@id": `${url}#breadcrumb` } }),
        },
        ...(page.path === "/" ? [] : [breadcrumbs(page)]),
        ...(page.kind === "docs" ? [article(page)] : []),
        ...(page.things ?? []),
      ]
    : [ORGANIZATION, WEBSITE];
  // "<" can't end the script early when it's written as its escape.
  return JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(
    /</g,
    "\\u003c",
  );
}

/** The theme switch's two faces: the sun shows on dark (switch to light), the moon on light. */
const SUN = `<svg class="sun" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
const MOON = `<svg class="moon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M20 14.6A8.2 8.2 0 0 1 9.4 4a8.2 8.2 0 1 0 10.6 10.6z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`;

/** The page's ground in each theme (styles.css, --ground), for the browser's own bar. */
const LIGHT_GROUND = "#fbf9f4";
const DARK_GROUND = "#10181b";

/**
 * The saved theme, set before the page paints so it never flashes the other one. Dark is the
 * default (the page is served with no `data-mode`, which the stylesheet reads as dark; the owner
 * asked for it on 2026-11-17); a choice is kept in this browser only. The attribute and the key
 * are the dashboard's (`data-mode`, `livery.darkMode`: "off" is light), so the two read alike.
 */
/**
 * The site's faces as a script asks for them: the headings' serif and its italic, the sans and
 * the mono (site.ts writes their `@font-face` rules into the linked font stylesheet).
 */
const FACES = [
  '420 1em "Source Serif 4"',
  'italic 420 1em "Source Serif 4"',
  '400 1em "Hanken Grotesk"',
  '400 1em "Commit Mono"',
];

/**
 * The first frame is in the site's faces. The font stylesheet holds the first paint until it
 * has arrived, but a browser may still read the font files out of it a frame late (WebKit does
 * when the page's words were there before the stylesheet): one frame with no text and every
 * box a pixel or two off. So the page's body is kept unseen from the start (`fonts-wait`,
 * styles.css) and shown when the stylesheet is in and each face has been read: `liveryFaces` is
 * called by the stylesheet's link. A stylesheet that fails, a browser without the font API, a
 * face that takes over half a second and, last of all, five seconds from the start each show
 * the page as it is. Without scripts nothing is ever hidden.
 */
const FONTS_EARLY = `(function(){var r=document.documentElement,show=function(){r.classList.remove("fonts-wait")};r.classList.add("fonts-wait");window.liveryFaces=function(ok){var f=document.fonts;if(!ok||!f||!f.load)return show();Promise.all(${JSON.stringify(FACES)}.map(function(face){return f.load(face)})).then(show,show);setTimeout(show,500)};setTimeout(show,5000)})()`;

const THEME_EARLY = `document.documentElement.classList.add("js");try{if(localStorage.getItem("livery.darkMode")==="off"){document.documentElement.dataset.mode="light";document.querySelector('meta[name="theme-color"]').content="${LIGHT_GROUND}"}}catch(e){}`;

/**
 * The switches (the header's, and the one in a phone's menu): the theme changes at once (a
 * cross-fade of the page would fade the header too, and nothing in the header moves), the
 * choice is saved and the bar's colour kept in step. `js` on the page says scripts run, so the
 * stylesheet can offer what needs them (the phone's menu).
 */
const THEME_SWITCH = `(function(){var bs=document.querySelectorAll(".theme-toggle"),r=document.documentElement,m=document.querySelector('meta[name="theme-color"]');function sync(){var l=r.dataset.mode==="light",n="Switch to "+(l?"dark":"light")+" theme";bs.forEach(function(b){b.setAttribute("aria-label",n);b.title=n});m.content=l?"${LIGHT_GROUND}":"${DARK_GROUND}"}sync();bs.forEach(function(b){b.addEventListener("click",function(){var light=r.dataset.mode!=="light";try{localStorage.setItem("livery.darkMode",light?"off":"on")}catch(e){}if(light)r.dataset.mode="light";else delete r.dataset.mode;sync()})})})()`;

const MENU = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 8h16M4 16h16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;

/**
 * The header: a bar across the top of the page. It is clear over the painting at the top of a
 * page, and paper with a hairline once the page has scrolled (site.js, styles.css).
 */
const header = (page: Page) => `<header class="site-header">
  <div class="bar">
    <a class="brand" href="/" aria-label="Livery, home">${MARK}<span>Livery</span></a>
    <nav aria-label="Main">
      ${NAV.map(([label, path]) => `<a href="${path}"${page.path.startsWith(path) ? ' aria-current="page"' : ""}>${label}</a>`).join("\n      ")}
    </nav>
    <div class="account">
      <a class="github-link" href="${GITHUB}" rel="noopener" aria-label="Livery on GitHub" title="Livery on GitHub">${GITHUB_MARK}</a>
      <button type="button" class="theme-toggle" aria-label="Switch to dark theme" title="Switch to dark theme">${SUN}${MOON}</button>
      <a class="sign-in" href="${SIGN_IN}">Sign in</a>
      <a class="action action-primary action-small" href="${SIGN_UP}">Start free</a>
      <button type="button" class="menu-toggle" aria-expanded="false" aria-controls="site-menu" aria-label="Menu">${MENU}</button>
    </div>
  </div>
  <div class="menu-sheet" id="site-menu" hidden>
    <nav aria-label="Menu">
      ${NAV.map(([label, path]) => `<a href="${path}"${page.path.startsWith(path) ? ' aria-current="page"' : ""}>${label}</a>`).join("\n      ")}
      <a href="${GITHUB}" rel="noopener">${GITHUB_MARK}<span>GitHub</span></a>
    </nav>
    <div class="menu-foot">
      <a class="action action-secondary" href="${SIGN_IN}">Sign in</a>
      <button type="button" class="theme-toggle" aria-label="Switch to dark theme" title="Switch to dark theme">${SUN}${MOON}</button>
    </div>
  </div>
</header>`;

const footerLinks = (links: [label: string, href: string][]) =>
  links.map(([label, href]) => `<a href="${href}">${label}</a>`).join("\n      ");

const footer = (page: Page) => `<footer class="site-footer">
  <div class="footer-grid">
    <div class="footer-about">
      <a class="brand" href="/" aria-label="Livery, home">${MARK}<span>Livery</span></a>
      <p>Every business on your platform edits its own transactional emails, in its own logo, colours and sender. Your app keeps its code and its email provider. Free and open source.</p>
      ${starAsk().html}
    </div>
    <nav aria-label="Product">
      <p class="footer-heading">Product</p>
      ${footerLinks([
        ["Features", "/features/"],
        ["Emails with AI", "/ai/"],
        ["How it works", "/how-it-works/"],
        ["Use cases", "/use-cases/"],
        ["White-label emails", "/white-label-transactional-emails/"],
        ["Pricing", "/pricing/"],
        ["Compare", "/compare/"],
        ["Alternatives", "/alternatives/"],
      ])}
    </nav>
    <nav aria-label="Developers">
      <p class="footer-heading">Developers</p>
      ${footerLinks([
        ["Quickstart", "/docs/"],
        ["Keys, sending and the API", "/docs/api/"],
        ["SDK", "/docs/sdk/"],
        ["CLI", "/docs/cli/"],
        ["MCP for assistants", "/docs/mcp/"],
        ["Workspaces by API", "/docs/workspaces/"],
        ["Render API", "/docs/render-api/"],
      ])}
      <a href="${NPM}/liverymail" rel="noopener">liverymail on npm</a>
    </nav>
    <nav aria-label="Livery">
      <p class="footer-heading">Livery</p>
      ${footerLinks([
        ["About", "/about/"],
        ["Support the project", "/support/"],
        ["GitHub", GITHUB],
        ["Sponsor", GITHUB_SPONSORS],
        ["Security and data", "/security/"],
        ["Privacy policy", "/privacy/"],
        ["Terms of service", "/terms/"],
        ["Data processing agreement", "/dpa/"],
        ["Start free", SIGN_UP],
        ["Sign in", SIGN_IN],
      ])}
      <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>
    </nav>
  </div>
  <p class="footer-note">${page.updated ? `Last updated <time datetime="${page.updated}">${longDate(page.updated)}</time>. ` : ""}${listed(page) ? `This page as Markdown: <a href="${twinPath(page.path)}">${twinPath(page.path)}</a>. ` : ""}The whole site for assistants: <a href="/llms.txt">llms.txt</a> and <a href="/llms-full.txt">llms-full.txt</a>.</p>
  ${painting("foot")}
</footer>`;

/** The id of an empty mark set where a page's first screen ends. */
const FIRST_SCREEN_END = "first-screen-end";

/**
 * A page's HTML with that mark in it: after its first block (the home page's hero, another
 * page's head); on a documentation page, before the first heading, code sample or table under
 * its title, or at its end if it has none. The head tells the browser not to paint before the
 * mark has been read (`rel="expect"`), so on a slow line the first screen appears whole.
 * Painted in pieces, its centred, balanced lines would be set again as the rest of each
 * sentence arrived, and the words already on screen would move. A browser that doesn't know
 * the hint paints as it always did.
 */
function withFirstScreenEnd(html: string): string {
  const mark = `<span id="${FIRST_SCREEN_END}" hidden></span>`;
  const block = /<\/(?:header|section)>/.exec(html);
  const found = block
    ? block.index + block[0].length
    : html.search(/<h[23]|<figure|<div class="table-scroll"/);
  const at = found === -1 ? html.length : found;
  return html.slice(0, at) + mark + html.slice(at);
}

/** A whole HTML document for a page. */
export function document(page: Page, shell: Shell): string {
  const url = absolute(page.path);
  const title = escapeHtml(page.title);
  const description = escapeHtml(page.description);
  const imageAlt = escapeHtml(SHARE_IMAGE_ALT);
  const marked = withFirstScreenEnd(page.body.html);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
${
  listed(page)
    ? `<link rel="canonical" href="${url}">
<link rel="alternate" type="text/markdown" href="${twinPath(page.path)}" title="This page as Markdown">
<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">`
    : `<meta name="robots" content="noindex">`
}
<meta property="og:type" content="${page.kind === "docs" ? "article" : "website"}">
<meta property="og:site_name" content="Livery">
<meta property="og:locale" content="en_US">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SHARE_IMAGE}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${imageAlt}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${SHARE_IMAGE}">
<meta name="twitter:image:alt" content="${imageAlt}">
<meta name="theme-color" content="${DARK_GROUND}">
<meta name="color-scheme" content="dark light">
<script>${THEME_EARLY};${FONTS_EARLY}</script>
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icon-180.png">
<link rel="manifest" href="/site.webmanifest">
<link rel="expect" href="#${FIRST_SCREEN_END}" blocking="render">
<link rel="stylesheet" href="${shell.fonts}" onload="liveryFaces(1)" onerror="liveryFaces(0)">
<style>${shell.styles}</style>
</head>
<body>
<a class="skip" href="#main">Skip to the page</a>
${header(page)}
<main id="main"${page.kind ? ` class="${page.kind}"` : ""}>
${typographic(marked)}
</main>
${footer(page)}
<script>${THEME_SWITCH}</script>
<script type="application/ld+json">${structuredData(page)}</script>
<script src="${shell.script}" defer></script>
</body>
</html>
`;
}
