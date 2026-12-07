/**
 * The whole site as files: every page, its Markdown twin, what crawlers and assistants read
 * (sitemap.xml, robots.txt, llms.txt, llms-full.txt) and the assets. `build.ts` writes them to
 * `dist/`; the tests read them here.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { absolute } from "./content.ts";
import { outsideCode } from "./docs.ts";
import { FREE, GITHUB, LICENSE_NAME, MCP_URL, NPM, ONE_LINE, ORIGIN, SIGN_UP } from "./facts.ts";
import { document, twinPath, type Page, type Shell } from "./layout.ts";
import { about } from "./pages/about.ts";
import { ai } from "./pages/ai.ts";
import { alternatives } from "./pages/alternatives.ts";
import { compare } from "./pages/compare.ts";
import { docsPages } from "./pages/docs.ts";
import { features } from "./pages/features.ts";
import { home } from "./pages/home.ts";
import { howItWorks } from "./pages/how-it-works.ts";
import { legalPages } from "./pages/legal.ts";
import { notFound } from "./pages/not-found.ts";
import { pricing } from "./pages/pricing.ts";
import { security } from "./pages/security.ts";
import { support } from "./pages/support.ts";
import { useCases } from "./pages/use-cases.ts";
import { whiteLabel } from "./pages/white-label.ts";

/** Each file by its path on the site, such as `/features/index.html`. */
export type SiteFiles = Map<string, string | Uint8Array>;

const SRC = import.meta.dirname;
const PUBLIC = join(SRC, "../public");
const REPO = join(SRC, "../../..");
const FONTS = join(SRC, "../fonts");

/**
 * The site's four faces: files of its own in `apps/site/fonts`, cut down from the Fontsource
 * sources to the weights, optical size and characters the site sets (that folder's README says
 * how). `weight` and `style` are what each `@font-face` rule declares.
 * - Source Serif 4 at weight 420 in its display cut, for headings and the wordmark, and its
 *   italic for the home headline's one stressed word.
 * - Hanken Grotesk from 400 to 600, for text and controls.
 * - Commit Mono for code.
 */
const FACES = [
  { family: "Source Serif 4", file: "source-serif-4-display.woff2", weight: "420" },
  {
    family: "Source Serif 4",
    file: "source-serif-4-display-italic.woff2",
    weight: "420",
    style: "italic",
  },
  { family: "Hanken Grotesk", file: "hanken-grotesk-400-600.woff2", weight: "400 600" },
  { family: "Commit Mono", file: "commit-mono-400.woff2", weight: "400" },
] as const;

/**
 * The faces as one stylesheet, each file inside it as a `data:` address. A page links it from
 * its head, where a stylesheet holds the first paint until it has arrived: so every face is
 * there for the first frame, all of them or none, and no page is ever shown in a fallback and
 * then set again. It is named by its content and cached for good, so it is fetched once for
 * the whole site. `block`: a face is never swapped for another while it is being read in.
 */
const fontStyles = (): string =>
  FACES.map(
    (face) =>
      `@font-face{font-family:"${face.family}";${"style" in face ? `font-style:${face.style};` : ""}font-weight:${face.weight};font-display:block;src:url(data:font/woff2;base64,${readFileSync(join(FONTS, face.file)).toString("base64")}) format("woff2")}`,
  ).join("\n");

/** A name that changes with the content, so the file can be cached for good. */
const hashed = (name: string, extension: string, content: string | Uint8Array) =>
  `/assets/${name}.${createHash("sha256").update(content).digest("hex").slice(0, 10)}.${extension}`;

/**
 * The stylesheet small enough to sit in every page's head, so no page waits on a second
 * request before it paints: comments out, and the space that only people need.
 */
const minified = (css: string): string =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{};,])\s*/g, "$1")
    .replace(/:\s+/g, ":")
    .replace(/;}/g, "}")
    .trim();

const git = (...args: string[]): string | undefined => {
  try {
    return execFileSync("git", args, { cwd: REPO, encoding: "utf8", stdio: "pipe" }).trim();
  } catch {
    return undefined;
  }
};

/**
 * The day a page last changed: its sources' last commit, or today while one of them has changes
 * nobody committed. Without git (a build from an archive) pages carry no date, since a made-up
 * one would mislead a crawler.
 */
function updatedOn(sources: string[] | undefined): string | undefined {
  if (!sources?.length) return undefined;
  // A shallow clone knows one commit, so every file would seem to have changed in it.
  if (git("rev-parse", "--is-shallow-repository") !== "false") return undefined;
  const pending = git("status", "--porcelain", "--", ...sources);
  if (pending === undefined) return undefined;
  if (pending !== "") return new Date().toISOString().slice(0, 10);
  return git("log", "-1", "--format=%cs", "--", ...sources) || undefined;
}

/** Every page of the site but the not-found page, in the order llms.txt lists them. */
export const pages = (): Page[] =>
  [
    home,
    features,
    ai,
    howItWorks,
    useCases,
    whiteLabel,
    pricing,
    compare,
    alternatives,
    security,
    about,
    support,
    ...docsPages(),
    ...legalPages(),
  ].map((page) => ({
    ...page,
    updated: updatedOn(page.sources),
  }));

/**
 * A page as Markdown. Under its heading it says what Livery is, where the page lives and when
 * it changed, for an assistant that fetched this file alone.
 */
const twin = (page: Page) => {
  const facts = [
    ...(page.path === "/" ? [] : [ONE_LINE]),
    `Page: ${absolute(page.path)}${page.updated ? ` · Last updated: ${page.updated}` : ""}`,
  ];
  return `${page.body.md.replace(/^(# .*)$/m, `$1\n\n${facts.map((fact) => `> ${fact}`).join("\n>\n")}`)}\n`;
};

/** A page's name without the site's: "Pricing: … | Livery" lists as "Pricing: …". */
const nameOf = (page: Page) => page.title.replace(/ \| Livery.*$/, "");

/** A page's line in llms.txt: its twin, and what the page is about. */
const line = (page: Page) =>
  `- [${nameOf(page)}](${absolute(twinPath(page.path))}): ${page.description}`;

/** Reference an assistant can skip when it's short of room: llms.txt's "Optional" section. */
const optional = (page: Page) =>
  page.path.startsWith("/docs/send-") || page.path === "/docs/render-api/";

const SUMMARY = `> ${ONE_LINE} A single business can use it too. Developers keep their code and their email provider: the SDK renders in their own process, or Livery sends through a provider they connect. AI assistants build and draft emails through MCP, and a person publishes.`;

function llmsIndex(all: Page[]): string {
  const docs = all.filter((page) => page.path.startsWith("/docs/") && !optional(page));
  const product = all.filter((page) => !page.path.startsWith("/docs/"));
  const updated = all
    .flatMap((page) => (page.updated ? [page.updated] : []))
    .toSorted((a, b) => a.localeCompare(b))
    .at(-1);
  return `# Livery

${SUMMARY}

Key facts:

- The API is at https://api.liverymail.com (\`POST /v1/send\` sends a published email).
- The MCP server is at ${MCP_URL} (Streamable HTTP, OAuth 2.1).
- The SDK is the npm package \`liverymail\`. The CLI is \`@liverymail/cli\`.
- Livery is free and open source (${LICENSE_NAME}): ${GITHUB}. There are no paid plans. The hosted service allows up to ${FREE.workspaces} Workspaces per Account, ${FREE.emailsPerWorkspace} emails per Workspace and unlimited editors, raised on request; a self-hosted Livery has no limits.
- Every page of ${ORIGIN} is also served as Markdown at the same address ending in \`.md\`. All of them in one file: ${ORIGIN}/llms-full.txt${updated ? `\n- Last updated: ${updated}.` : ""}

## Product

${product.map(line).join("\n")}

## Documentation

${docs.map(line).join("\n")}

## Links

- [Start free](${SIGN_UP}): sign up, no card needed
- [Source code on GitHub](${GITHUB}): ${LICENSE_NAME}
- [MCP server for assistants](${MCP_URL}): Streamable HTTP, OAuth 2.1
- [liverymail on npm](${NPM}/liverymail): the SDK
- [@liverymail/cli on npm](${NPM}/@liverymail/cli): the CLI and the local MCP server

## Optional

${all.filter(optional).map(line).join("\n")}
`;
}

/** Every page in one document: one title, and each page's headings a level down. */
const llmsFull = (all: Page[]) =>
  `# Livery: the whole site\n\n${SUMMARY}\n\n${all
    .map((page) => outsideCode(twin(page).trim(), (prose) => prose.replace(/^(#{1,5}) /gm, "#$1 ")))
    .join("\n\n")}\n`;

const sitemap = (all: Page[]) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${all.map((page) => `  <url><loc>${absolute(page.path)}</loc>${page.updated ? `<lastmod>${page.updated}</lastmod>` : ""}</url>`).join("\n")}
</urlset>
`;

const ROBOTS = `# Everyone is welcome, assistants and their crawlers included.
# The site as Markdown: ${ORIGIN}/llms.txt
User-agent: *
Allow: /

Sitemap: ${ORIGIN}/sitemap.xml
`;

/**
 * Cloudflare's headers file. Assets named by their content are cached for good; screenshots and
 * the painting, named by what they show, for a week. A twin names its page as canonical, so a
 * search engine lists the page and credits it with the twin.
 */
const headers = (all: Page[]) => `/assets/*
  Cache-Control: public, max-age=31536000, immutable

/shots/*
  Cache-Control: public, max-age=604800

/backgrounds/*
  Cache-Control: public, max-age=604800

/*.md
  Content-Type: text/markdown; charset=utf-8

${all.map((page) => `${twinPath(page.path)}\n  Link: <${absolute(page.path)}>; rel="canonical"`).join("\n\n")}

/llms.txt
  Content-Type: text/plain; charset=utf-8

/llms-full.txt
  Content-Type: text/plain; charset=utf-8
  X-Robots-Tag: noindex
`;

const MANIFEST = JSON.stringify({
  name: "Livery",
  short_name: "Livery",
  start_url: "/",
  display: "browser",
  background_color: "#fbf9f4",
  theme_color: "#fbf9f4",
  icons: [
    { src: "/icon-180.png", sizes: "180x180", type: "image/png" },
    { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
  ],
});

function publicFiles(directory = PUBLIC, prefix = "/"): [string, Uint8Array][] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? publicFiles(join(directory, entry.name), `${prefix}${entry.name}/`)
      : entry.name.startsWith(".")
        ? []
        : [
            [`${prefix}${entry.name}`, readFileSync(join(directory, entry.name))] as [
              string,
              Uint8Array,
            ],
          ],
  );
}

export async function buildSite(): Promise<SiteFiles> {
  const files: SiteFiles = new Map();
  const css = readFileSync(join(SRC, "styles.css"), "utf8");
  const script = readFileSync(join(SRC, "site.js"), "utf8");
  const fonts = fontStyles();
  const shell: Shell = {
    styles: minified(css),
    script: hashed("site", "js", script),
    fonts: hashed("fonts", "css", fonts),
  };
  files.set(shell.script, script);
  files.set(shell.fonts, fonts);
  for (const [path, content] of publicFiles()) files.set(path, content);

  const all = pages();
  const paths = new Set<string>();
  for (const page of all) {
    if (paths.has(page.path)) throw new Error(`two pages at ${page.path}`);
    paths.add(page.path);
    files.set(`${page.path}index.html`, document(page, shell));
    files.set(twinPath(page.path), twin(page));
  }
  files.set("/404.html", document(notFound, shell));
  files.set("/sitemap.xml", sitemap(all));
  files.set("/robots.txt", ROBOTS);
  files.set("/_headers", headers(all));
  files.set("/site.webmanifest", MANIFEST);
  files.set("/llms.txt", llmsIndex(all));
  files.set("/llms-full.txt", llmsFull(all));
  return Promise.resolve(files);
}
