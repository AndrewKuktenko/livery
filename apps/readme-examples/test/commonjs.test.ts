/**
 * packages/sdk/README.md's TypeScript setting for CommonJS projects (ADR 0027): with it, a
 * CommonJS module type-checks its `import` of the ESM-only liverymail; with node16 it doesn't.
 */
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const ROOT = join(import.meta.dirname, "../../..");
const TSC = join(ROOT, "node_modules/.bin/tsc");

/** The README's tsconfig: its JSON block that sets compilerOptions. */
async function readmeTsconfig(): Promise<{ compilerOptions: Record<string, string> }> {
  const readme = await readFile(join(ROOT, "packages/sdk/README.md"), "utf8");
  const json = [...readme.matchAll(/^```json\n([\s\S]*?)^```$/gm)]
    .map(([, code]) => JSON.parse(code!) as { compilerOptions?: Record<string, string> })
    .find((config) => config.compilerOptions);
  if (!json?.compilerOptions) throw new Error("packages/sdk/README.md has no tsconfig block");
  return { compilerOptions: json.compilerOptions };
}

async function typecheck(compilerOptions: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(import.meta.dirname, "../commonjs/.tsc-"));
  try {
    const config = {
      compilerOptions: {
        ...compilerOptions,
        strict: true,
        noEmit: true,
        types: ["node"],
        // Only because the workspace's liverymail is its TypeScript source, not dist/.
        allowImportingTsExtensions: true,
      },
      files: ["../app.cts"],
    };
    await writeFile(join(dir, "tsconfig.json"), JSON.stringify(config));
    const run = spawnSync(TSC, ["-p", dir], { encoding: "utf8" });
    return run.status === 0 ? "ok" : run.stdout;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("TypeScript in a CommonJS project", () => {
  test("type-checks an import of liverymail with the README's settings", async () => {
    const { compilerOptions } = await readmeTsconfig();
    expect(await typecheck(compilerOptions)).toBe("ok");
  });

  test("doesn't with module node16", async () => {
    const { compilerOptions } = await readmeTsconfig();
    expect(
      await typecheck({ ...compilerOptions, module: "node16", moduleResolution: "node16" }),
    ).toContain("TS1479");
  });
});
