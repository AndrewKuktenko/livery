/**
 * Keeps docs/render-api.md and its examples together. Every code block in it except JSON is,
 * character for character, a file in examples/, which `pnpm test:render-image` runs against the
 * Docker image (test/image.test.ts); every example appears in it. JSON blocks are what the server
 * returns, so they must parse as the contract says. Links must reach a file.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { RENDER_ERROR_CODES, RenderResult } from "@livery/contract";
import { describe, expect, test } from "vitest";

const DOC = join(import.meta.dirname, "../../../docs/render-api.md");
const EXAMPLES = join(import.meta.dirname, "../examples");
/** The fence language each example's extension is shown under. */
const LANGUAGE: Record<string, string> = {
  sh: "sh",
  py: "python",
  rb: "ruby",
  php: "php",
  go: "go",
};

const text = readFileSync(DOC, "utf8");
const blocks = [...text.matchAll(/^```(\S*)\n([\s\S]*?)^```$/gm)].map((match) => ({
  line: text.slice(0, match.index).split("\n").length,
  lang: match[1]!,
  code: match[2]!.trimEnd(),
}));
const examples = readdirSync(EXAMPLES).map((file) => ({
  file,
  lang: LANGUAGE[file.split(".").pop()!],
  code: readFileSync(join(EXAMPLES, file), "utf8").trimEnd(),
}));

describe("docs/render-api.md", () => {
  test("every block but JSON is an example that test/image.test.ts runs", () => {
    const known = new Set(examples.map(({ lang, code }) => `${lang}\n${code}`));
    const untested = blocks
      .filter(({ lang, code }) => lang !== "json" && !known.has(`${lang}\n${code}`))
      .map(({ line, lang, code }) => `docs/render-api.md:${line} (${lang}):\n${code}`);
    expect(untested).toEqual([]);
  });

  test("shows every example, under its language", () => {
    expect(examples.filter(({ lang }) => lang === undefined).map(({ file }) => file)).toEqual([]);
    const shown = new Set(blocks.map(({ lang, code }) => `${lang}\n${code}`));
    const unshown = examples
      .filter(({ lang, code }) => !shown.has(`${lang}\n${code}`))
      .map(({ file }) => file);
    expect(unshown).toEqual([]);
  });

  test("has an example in curl, Python, Ruby, PHP and Go", () => {
    const languages = new Set(blocks.map(({ lang }) => lang));
    expect([...languages]).toEqual(expect.arrayContaining(["sh", "python", "ruby", "php", "go"]));
    expect(blocks.some(({ lang, code }) => lang === "sh" && code.includes("curl "))).toBe(true);
  });

  test("its JSON blocks are Render results as the contract defines them", () => {
    const json = blocks.filter(({ lang }) => lang === "json");
    expect(json.length).toBeGreaterThan(0);
    for (const block of json) {
      const parsed: unknown = JSON.parse(block.code);
      expect(RenderResult.safeParse(parsed).error, `line ${block.line}`).toBeUndefined();
    }
  });

  test("names every error code the server answers with", () => {
    const missing = RENDER_ERROR_CODES.filter((code) => !text.includes(`\`${code}\``));
    expect(missing).toEqual([]);
  });

  test("links reach a file in the repo", () => {
    const broken = [...text.matchAll(/\]\(([^)\s]+)\)/g)]
      .map(([, target]) => target!.replace(/#.*$/, ""))
      .filter((path) => path !== "" && !/^https?:/.test(path))
      .filter((path) => !existsSync(join(dirname(DOC), path)));
    expect(broken).toEqual([]);
  });
});
