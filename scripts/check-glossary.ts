/**
 * Glossary guard, run by `pnpm check`.
 *
 * GLOSSARY.md fixes the vocabulary: Account, Workspace, Template, and so on. Synonyms (brand,
 * org, organization, client, tenant) must not appear in identifiers, API routes or UI strings. This scans
 * the code of apps/ and packages/ (comments are prose and are skipped; so are import paths) and the
 * READMEs, prose included, since they're the docs developers read first, and fails on any banned
 * word, unless glossary-allowlist.txt allows it for that file.
 *
 * Usage: node scripts/check-glossary.ts
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const SCAN_DIRS = ["apps", "packages", "scripts"];
const EXTENSIONS = /\.(ts|tsx|js|mjs|cjs|md)$/;
/** Markdown is all prose: its words are checked, comments or not. */
const MARKDOWN = /\.md$/;
/** Generated or gitignored: Playwright's failure reports quote the page, whatever it says. */
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "coverage",
  "drizzle",
  "test-results",
  "test-results-linux",
  "playwright-report",
]);

/** Banned words, matched as whole words after splitting camelCase, snake_case and kebab-case. */
const BANNED = new Map<string, string>([
  ["brand", "Workspace or Theme"],
  ["brands", "Workspaces or Themes"],
  ["branding", "Theme"],
  ["org", "Workspace"],
  ["orgs", "Workspaces"],
  ["organization", "Account or Workspace"],
  ["organizations", "Accounts or Workspaces"],
  ["organisation", "Workspace"],
  ["organisations", "Workspaces"],
  ["client", "Workspace"],
  ["clients", "Workspaces"],
  ["tenant", "Workspace"],
  ["tenants", "Workspaces"],
]);

/** Banned two-word phrases, matched on consecutive words of a line (`endUser`, `end user`). */
const BANNED_PHRASES = new Map<string, string>([
  ["partial publish", "Selected publish"],
  ["render proxy", "Render server"],
  ["global slot", "Shared Slot"],
  ["global slots", "Shared Slots"],
  ["rendering service", "Render server"],
]);

interface Allowance {
  path: string;
  term: string;
}

function readAllowlist(): Allowance[] {
  const text = readFileSync(join(ROOT, "glossary-allowlist.txt"), "utf8");
  return text
    .split("\n")
    .map((line) => line.replace(/#.*/, "").trim())
    .filter(Boolean)
    .map((line) => {
      const [path = "", term = ""] = line.split(/\s+/);
      return { path, term };
    });
}

function isAllowed(allowlist: Allowance[], file: string, term: string): boolean {
  return allowlist.some(
    (a) =>
      (file === a.path || file.startsWith(a.path.endsWith("/") ? a.path : `${a.path}/`)) &&
      (a.term === "*" || a.term === term),
  );
}

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(join(dir, entry.name));
    } else if (EXTENSIONS.test(entry.name)) {
      yield join(dir, entry.name);
    }
  }
}

/** Blanks out comments (keeping newlines so line numbers survive). Strings are kept. */
function stripComments(source: string): string {
  let out = "";
  let quote: string | undefined;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (quote) {
      out += ch;
      if (ch === "\\") {
        out += next ?? "";
        i++;
      } else if (ch === quote) {
        quote = undefined;
      }
    } else if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i++;
      out += "\n";
    } else if (ch === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const comment = source.slice(i, end === -1 ? source.length : end + 2);
      out += comment.replace(/[^\n]/g, " ");
      i += comment.length - 1;
    } else {
      if (ch === '"' || ch === "'" || ch === "`") quote = ch;
      out += ch;
    }
  }
  return out;
}

/**
 * Import paths and absolute URLs name other people's things, not our vocabulary, and `/v1/…`
 * route paths are the API's published URLs, which stay as they shipped.
 */
function stripForeignNames(code: string): string {
  return code
    .replace(/(\bfrom\s*|\bimport\s*\(?\s*)(["'])[^"'\n]*\2/g, (match) =>
      match.replace(/["'][^"']*["']/, '""'),
    )
    .replace(/\bhttps?:\/\/[^\s"'`]*/g, "")
    .replace(/\/v1\/[^\s"'`]*/g, "");
}

function words(token: string): string[] {
  return token
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const allowlist = readAllowlist();
const problems: string[] = [];
const files = [join(ROOT, "README.md"), ...SCAN_DIRS.flatMap((dir) => [...walk(join(ROOT, dir))])];
for (const path of files) {
  const file = relative(ROOT, path);
  const source = readFileSync(path, "utf8");
  const code = MARKDOWN.test(path) ? source : stripComments(source);
  const lines = stripForeignNames(code).split("\n");
  lines.forEach((line, index) => {
    const lineWords: string[] = [];
    for (const token of line.match(/[A-Za-z][A-Za-z0-9_-]*/g) ?? []) {
      for (const word of words(token)) {
        lineWords.push(word);
        const instead = BANNED.get(word);
        if (instead && !isAllowed(allowlist, file, word)) {
          problems.push(`${file}:${index + 1}: "${token}" says "${word}"; use ${instead}`);
        }
      }
    }
    lineWords.slice(1).forEach((word, i) => {
      const phrase = `${lineWords[i]} ${word}`;
      const instead = BANNED_PHRASES.get(phrase);
      if (instead && !isAllowed(allowlist, file, phrase.replace(" ", "-"))) {
        problems.push(`${file}:${index + 1}: says "${phrase}"; use ${instead}`);
      }
    });
  });
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  console.error(
    `\n${problems.length} glossary violation(s). See GLOSSARY.md, or add a deliberate use to glossary-allowlist.txt.`,
  );
  process.exit(1);
}
