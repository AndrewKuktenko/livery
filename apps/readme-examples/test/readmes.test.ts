/**
 * Keeps the READMEs and their examples together. Every TypeScript, JavaScript or HTML block in a
 * README must be, character for character, a `// #region readme` (`<!-- #region readme -->` in
 * HTML) of a file under src/ or the release consumer smoke test, which the other tests here and
 * `pnpm typecheck` run and check; every such region must appear in a README. JSON blocks must parse, every `livery` command in
 * a shell block or an MCP config must be one the CLI accepts, and links must reach a file.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { runCli } from "@liverymail/cli";
import { describe, expect, test } from "vitest";

const ROOT = join(import.meta.dirname, "../../..");
const READMES = [
  "README.md",
  "packages/sdk/README.md",
  "packages/cli/README.md",
  "packages/send-smtp/README.md",
  "packages/send-mailgun/README.md",
  "packages/send-ses/README.md",
  "packages/send-resend/README.md",
  "packages/send-sendgrid/README.md",
];
const EXAMPLE_DIRS = ["apps/readme-examples/src", "scripts/release/consumer"];
const LANGUAGES = new Set(["ts", "js", "json", "sh", "html"]);
/** The languages whose blocks must be examples that run. */
const EXAMPLE_LANGUAGES = new Set(["ts", "js", "html"]);
/** Package READMEs are read on npm too, so they link into the repository with absolute URLs. */
const REPO_URL = "https://github.com/AndrewKuktenko/livery/blob/main/";

interface Block {
  readme: string;
  line: number;
  lang: string;
  code: string;
}

function blocksOf(readme: string): Block[] {
  const text = readFileSync(join(ROOT, readme), "utf8");
  return [...text.matchAll(/^```(\S*)\n([\s\S]*?)^```$/gm)].map((match) => ({
    readme,
    line: text.slice(0, match.index).split("\n").length,
    lang: match[1]!,
    code: match[2]!.trimEnd(),
  }));
}

function* files(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else yield path;
  }
}

const REGION_START = new Set(["// #region readme", "<!-- #region readme -->"]);
const REGION_END = new Set(["// #endregion", "<!-- #endregion -->"]);

/**
 * Each `// #region readme` … `// #endregion` (or `<!-- #region readme -->` … `<!-- #endregion -->`)
 * in a file, without its common indentation.
 */
function regionsOf(file: string): string[] {
  const lines = readFileSync(file, "utf8").split("\n");
  const regions: string[] = [];
  let start: number | undefined;
  lines.forEach((line, index) => {
    if (REGION_START.has(line.trim())) start = index + 1;
    else if (REGION_END.has(line.trim()) && start !== undefined) {
      const body = lines.slice(start, index);
      const indent = Math.min(
        ...body.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length),
      );
      regions.push(
        body
          .map((l) => l.slice(indent))
          .join("\n")
          .trimEnd(),
      );
      start = undefined;
    }
  });
  return regions;
}

const blocks = READMES.flatMap(blocksOf);
const examples = EXAMPLE_DIRS.flatMap((dir) =>
  [...files(join(ROOT, dir))].flatMap((file) =>
    regionsOf(file).map((code) => ({ file: relative(ROOT, file), code })),
  ),
);
const where = (block: Block) => `${block.readme}:${block.line}`;

/** Splits a shell line into words, honouring quotes. Enough for the commands in the READMEs. */
function shellWords(line: string): string[] {
  return [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
}

/** The `livery` arguments a command line runs, if it runs the CLI at all. */
function liveryArgs(words: string[]): string[] | undefined {
  const separator = words.indexOf("--");
  if (separator !== -1) return liveryArgs(words.slice(separator + 1));
  let rest = words.filter((word, i) => !/^[A-Z_]+=/.test(word) || i > 0);
  while (rest[0] && /^[A-Z_]+=/.test(rest[0])) rest = rest.slice(1);
  if (rest[0] === "npx") {
    rest = rest.slice(1).filter((word) => word !== "-y");
    if (rest[0] === "@liverymail/cli") rest = ["livery", ...rest.slice(1)];
  }
  if (rest[0] !== "livery") return undefined;
  const args: string[] = [];
  for (let i = 1; i < rest.length; i++) {
    const word = rest[i]!;
    if (word === "<" || word === ">") i++;
    else if (word === "|" || word === "&&" || word === "#") break;
    else args.push(word);
  }
  return args;
}

/** Whether the CLI accepts `args`: `--help` after them parses every flag but runs nothing. */
async function cliAccepts(args: string[]): Promise<string> {
  let stderr = "";
  const exitCode = await runCli([...args, "--help"], {
    env: {},
    fetch: () => Promise.reject(new Error("no network")),
    stdout: { write: () => true },
    stderr: { write: (chunk: string) => void (stderr += chunk) },
  });
  return exitCode === 0 ? "ok" : stderr;
}

describe("the READMEs", () => {
  test("every published package has one, and the repo too", () => {
    expect(READMES.filter((readme) => !existsSync(join(ROOT, readme)))).toEqual([]);
  });

  test("every code block names its language", () => {
    const unnamed = blocks.filter(({ lang }) => !LANGUAGES.has(lang)).map(where);
    expect(unnamed).toEqual([]);
  });

  test("every TypeScript, JavaScript and HTML block is an example that runs", () => {
    const known = new Set(examples.map(({ code }) => code));
    const untested = blocks
      .filter(({ lang, code }) => EXAMPLE_LANGUAGES.has(lang) && !known.has(code))
      .map((block) => `${where(block)}:\n${block.code}`);
    expect(untested).toEqual([]);
  });

  test("every example appears in a README", () => {
    const shown = new Set(blocks.map(({ code }) => code));
    const unshown = examples
      .filter(({ code }) => !shown.has(code))
      .map(({ file, code }) => `${file}:\n${code}`);
    expect(unshown).toEqual([]);
  });

  test("JSON blocks parse, and MCP configs start a real `livery` command", async () => {
    const problems: string[] = [];
    for (const block of blocks.filter(({ lang }) => lang === "json")) {
      const parsed = JSON.parse(block.code) as {
        mcpServers?: Record<string, { command: string; args: string[] }>;
      };
      for (const server of Object.values(parsed.mcpServers ?? {})) {
        const args = liveryArgs([server.command, ...server.args]) ?? ["(not livery)"];
        const verdict = await cliAccepts(args);
        if (verdict !== "ok") problems.push(`${where(block)}: ${verdict}`);
      }
    }
    expect(problems).toEqual([]);
  });

  test("every `livery` command in a shell block is one the CLI accepts", async () => {
    const commands: string[] = [];
    const problems: string[] = [];
    for (const block of blocks.filter(({ lang }) => lang === "sh")) {
      for (const line of block.code.split("\n")) {
        if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
        const args = liveryArgs(shellWords(line.replace(/\s#\s.*$/, "")));
        if (args === undefined) continue;
        commands.push(line);
        const verdict = await cliAccepts(args);
        if (verdict !== "ok") problems.push(`${where(block)}: ${line}\n${verdict}`);
      }
    }
    expect(problems).toEqual([]);
    expect(commands.length).toBeGreaterThan(5);
  });

  // `livery` on npm is an unrelated package: `npx livery` before the CLI is installed downloads
  // and runs it. Only `npx @liverymail/cli` is sure to run the CLI. Prose may still warn about it.
  test("no shell block or MCP config runs `npx livery`, which is another package", () => {
    const wrong: string[] = [];
    for (const block of blocks.filter(({ lang }) => lang === "sh")) {
      for (const line of block.code.split("\n")) {
        if (/\bnpx\s+(?:-\S+\s+)*livery\b/.test(line)) wrong.push(`${where(block)}: ${line}`);
      }
    }
    for (const block of blocks.filter(({ lang }) => lang === "json")) {
      const parsed = JSON.parse(block.code) as {
        mcpServers?: Record<string, { command: string; args: string[] }>;
      };
      for (const { command, args } of Object.values(parsed.mcpServers ?? {})) {
        const runs = args.find((arg) => !arg.startsWith("-"));
        if (command === "npx" && runs === "livery")
          wrong.push(`${where(block)}: ${args.join(" ")}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  test("links reach a file in the repo", () => {
    const broken: string[] = [];
    for (const readme of READMES) {
      const text = readFileSync(join(ROOT, readme), "utf8");
      for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
        const path = target!.replace(/#.*$/, "");
        let file: string | undefined;
        if (path.startsWith(REPO_URL)) file = join(ROOT, path.slice(REPO_URL.length));
        else if (/^https?:/.test(path) || path === "") continue;
        else if (readme !== "README.md") broken.push(`${readme}: ${target} (use ${REPO_URL}…)`);
        else file = join(dirname(join(ROOT, readme)), path);
        if (file !== undefined && !existsSync(file)) broken.push(`${readme}: ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });
});
