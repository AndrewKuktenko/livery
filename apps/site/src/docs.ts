/**
 * The documentation pages that are the repository's own READMEs and docs, so there is one copy
 * of each: the one npm shows and the tests run (apps/readme-examples). Their links to other
 * files of the repository become links to the site's pages, or plain words where the site has
 * no such page.
 */
import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { Marked } from "marked";
import { absolute, escapeHtml, inlineCode, slug, type Piece } from "./content.ts";
import { ORIGIN } from "./facts.ts";

const REPO = join(import.meta.dirname, "../../..");
const GITHUB = "https://github.com/AndrewKuktenko/livery/blob/main/";

/** Where each file of the repository is on the site. A `#heading` names one section's page. */
const SITE_PATHS: Record<string, string> = {
  "packages/sdk/README.md": "/docs/sdk/",
  "packages/cli/README.md": "/docs/cli/",
  "packages/send-smtp/README.md": "/docs/send-smtp/",
  "packages/send-ses/README.md": "/docs/send-ses/",
  "packages/send-mailgun/README.md": "/docs/send-mailgun/",
  "packages/send-resend/README.md": "/docs/send-resend/",
  "packages/send-sendgrid/README.md": "/docs/send-sendgrid/",
  "docs/render-api.md": "/docs/render-api/",
  "docs/developers.md": "/docs/api/",
  "docs/privacy-policy.md": "/privacy/",
  "docs/terms-of-service.md": "/terms/",
  "docs/dpa.md": "/dpa/",
  "README.md": "/how-it-works/",
  "README.md#connect-a-hosted-assistant": "/docs/mcp/",
  "README.md#make-a-workspace-for-each-business-you-serve": "/docs/workspaces/",
  "GLOSSARY.md": "/docs/#the-words",
};

/** What the site calls the pages made from the repository's README. */
const README_PAGES: Record<string, string> = {
  "/how-it-works/": "How it works page",
  "/docs/mcp/": "Connect an assistant",
  "/docs/workspaces/": "Workspaces by API",
};

/** A file's name is no name for a page of the site: what the READMEs' link words become. */
const LINK_WORDS: Record<string, string> = {
  "CLI README": "CLI reference",
  "liverymail README": "SDK reference",
  "send-smtp README": "SMTP adapter page",
  "GLOSSARY.md": "the list of Livery's words",
  "docs/render-api.md": "Render API",
};

export const readRepo = (file: string): string => readFileSync(join(REPO, file), "utf8");

/**
 * One section of a file under a `##` or `###` heading, the heading included, up to the next
 * heading of its level or above.
 */
export function section(markdown: string, heading: string): string {
  const lines = markdown.split("\n");
  const start = lines.findIndex(
    (line) => /^#{2,3} /.test(line) && line.replace(/^#+ /, "") === heading,
  );
  if (start === -1) throw new Error(`no section "${heading}"`);
  const level = lines[start]!.indexOf(" ");
  const ends = new RegExp(`^#{1,${level}} `);
  // A "# comment" inside a code block is no heading.
  let inCode = false;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index++) {
    if (lines[index]!.trimStart().startsWith("```")) inCode = !inCode;
    else if (!inCode && ends.test(lines[index]!)) {
      end = index;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

/**
 * A code block under a heading of a file, the first unless `nth` counts further on: the site
 * shows the READMEs' tested code.
 */
export function codeUnder(file: string, heading: string, nth = 0): string {
  const lines = readRepo(file).split("\n");
  const start = lines.findIndex(
    (line) => /^#{1,4} /.test(line) && line.replace(/^#+ /, "") === heading,
  );
  if (start === -1) throw new Error(`${file} has no heading "${heading}"`);
  const blocks = [
    ...lines
      .slice(start + 1)
      .join("\n")
      .matchAll(/^```\w*\n([\s\S]*?)^```$/gm),
  ];
  const block = blocks[nth]?.[1];
  if (block === undefined) throw new Error(`${file} has no code block under "${heading}"`);
  return block.trimEnd();
}

/** Outside code blocks only: a block's text is shown as typed. */
export const outsideCode = (markdown: string, change: (prose: string) => string): string =>
  markdown
    .split(/(^```[\s\S]*?^```$)/m)
    .map((part) => (part.startsWith("```") ? part : change(part)))
    .join("");

/** Links to the repository's files, as links to the site's pages or as plain words. */
export function relink(markdown: string, file: string): string {
  return outsideCode(markdown, (prose) =>
    prose
      // The records of decisions aren't published: "(see ADR 0055)" says nothing here.
      .replace(/\s*\((?:see )?\[ADR \d+\]\([^)]+\)\)/g, "")
      .replace(/ [A-Z][^.]*\[ADR \d+\]\([^)]+\)\./g, "")
      .replace(/\[((?:[^\][]|`[^`]*`)+)\]\(([^)\s]+)\)/g, (whole, label: string, href: string) => {
        if (href.startsWith("#")) return whole;
        // A document that names a page of this site by its full address, so the link works
        // where the file is read too: here it is a link within the site.
        if (href.startsWith(`${ORIGIN}/`)) return `[${label}](${href.slice(ORIGIN.length)})`;
        const inRepo = href.startsWith(GITHUB)
          ? href.slice(GITHUB.length)
          : /^[a-z]+:/.test(href)
            ? undefined
            : normalize(join(dirname(file), href));
        if (inRepo === undefined) return whole;
        const [path, fragment] = inRepo.split("#") as [string, string | undefined];
        const ownPage = fragment ? SITE_PATHS[`${path}#${fragment}`] : undefined;
        const page = ownPage ?? SITE_PATHS[path];
        if (!page) return label;
        const name =
          label === "repository README"
            ? (README_PAGES[page] ?? label)
            : (LINK_WORDS[label] ?? label);
        return `[${name}](${page}${fragment && !ownPage && !page.includes("#") ? `#${fragment}` : ""})`;
      }),
  );
}

/** Markdown as the site's HTML: headings get ids, code and tables the site's own markup. */
export function renderMarkdown(markdown: string): string {
  const seen = new Map<string, number>();
  const marked = new Marked({
    gfm: true,
    renderer: {
      heading({ tokens, depth, text }) {
        const base = slug(text);
        const count = seen.get(base) ?? 0;
        seen.set(base, count + 1);
        const id = count === 0 ? base : `${base}-${count}`;
        const inner = this.parser.parseInline(tokens);
        return depth === 1 ? `<h1>${inner}</h1>\n` : `<h${depth} id="${id}">${inner}</h${depth}>\n`;
      },
      // marked hands codespans over raw (`<key>` stays `<key>`): inlineCode escapes them, and
      // says how each may break, as content.ts does for the site's own pages.
      codespan({ text }) {
        return inlineCode(text);
      },
      code({ text, lang }) {
        return `<figure class="code"><pre tabindex="0"><code class="language-${escapeHtml(lang ?? "text")}">${escapeHtml(text)}</code></pre></figure>\n`;
      },
      // Tables as content.ts makes them: the first cell a row heading, every other cell carrying
      // its column's name, so a phone can stack each row (styles.css, `.stack`).
      table({ header, rows }) {
        const cell = (tokens: Parameters<typeof this.parser.parseInline>[0]) =>
          this.parser.parseInline(tokens);
        const names = header.map((column) =>
          escapeHtml(column.text.replace(/`([^`]+)`/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1")),
        );
        const head = header.map((column) => `<th scope="col">${cell(column.tokens)}</th>`).join("");
        const body = rows
          .map(
            (row) =>
              `<tr>${row
                .map((value, index) =>
                  index === 0
                    ? `<th scope="row">${cell(value.tokens)}</th>`
                    : `<td data-label="${names[index] ?? ""}">${cell(value.tokens)}</td>`,
                )
                .join("")}</tr>`,
          )
          .join("");
        return `<table class="stack"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>\n`;
      },
      link({ href, tokens }) {
        const inner = this.parser.parseInline(tokens);
        return /^https?:/.test(href)
          ? `<a href="${escapeHtml(href)}" rel="noopener">${inner}</a>`
          : `<a href="${escapeHtml(href)}">${inner}</a>`;
      },
    },
  });
  return marked
    .parse(markdown, { async: false })
    .replace(/<table class="stack">/g, '<div class="table-scroll"><table class="stack">')
    .replace(/<\/table>/g, "</table></div>");
}

/** A document of the repository as a piece of a page. `title` replaces its first heading. */
export function fromRepo(
  file: string,
  options: {
    title: string;
    only?: string;
    drop?: string[];
    /** Words that are true of the repository and not of the hosted service, and theirs here. */
    replace?: [from: string, to: string][];
  },
): Piece {
  let markdown = readRepo(file);
  if (options.only) markdown = section(markdown, options.only).replace(/^## .*$/m, "");
  else markdown = markdown.replace(/^# .*$/m, "");
  for (const heading of options.drop ?? [])
    markdown = markdown.replace(section(markdown, heading), "");
  for (const [from, to] of options.replace ?? []) {
    if (!markdown.includes(from)) throw new Error(`${file} no longer says "${from}"`);
    markdown = markdown.replace(from, to);
  }
  markdown = `# ${options.title}\n\n${relink(markdown, file).trim()}\n`;
  return {
    html: renderMarkdown(markdown),
    md: outsideCode(markdown, (prose) =>
      prose.replace(/\]\((\/[^)\s]*)\)/g, (_, href: string) => `](${absolute(href)})`),
    ).trim(),
  };
}
