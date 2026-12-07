import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, test } from "vitest";
import { assemblePackage } from "../release/assemble.ts";

/** A staging tree as `tsc -p tsconfig.emit.json` leaves it: the repo layout, JS plus .d.ts. */
function staging(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "livery-emit-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const sdk = {
  "packages/sdk/src/index.js": 'export { greet } from "./greet.js";\n',
  "packages/sdk/src/index.d.ts": 'export { greet } from "./greet.ts";\n',
  "packages/sdk/src/greet.js":
    'import { shout } from "@livery/render";\nexport const greet = (name) => shout(`hi ${name}`);\n',
  "packages/sdk/src/greet.d.ts": "export declare const greet: (name: string) => string;\n",
  "packages/sdk/src/unused.js": "export const unused = 1;\n",
  "packages/render/src/index.js": 'export { shout } from "./shout.js";\n',
  "packages/render/src/index.d.ts": 'export { shout } from "./shout.ts";\n',
  "packages/render/src/shout.js": "export const shout = (text) => text.toUpperCase();\n",
  "packages/render/src/shout.d.ts": "export declare const shout: (text: string) => string;\n",
};

function plan(stagingDir: string, overrides: Partial<Parameters<typeof assemblePackage>[0]> = {}) {
  return {
    stagingDir,
    sourceDir: "packages/sdk/src",
    entries: ["index"],
    vendor: { "@livery/render": "packages/render/src/index" },
    externals: ["liquidjs"],
    outDir: join(stagingDir, "out"),
    ...overrides,
  };
}

describe("assembling a published package from the emitted workspace", () => {
  test("vendors workspace packages so the built entry runs on its own", async () => {
    const root = staging(sdk);

    assemblePackage(plan(root));

    const built = (await import(pathToFileURL(join(root, "out/index.js")).href)) as {
      greet: (name: string) => string;
    };
    expect(built.greet("ada")).toBe("HI ADA");
    expect(readFileSync(join(root, "out/greet.js"), "utf8")).toContain(
      'from "./vendor/render/index.js"',
    );
  });

  test("declarations point at the emitted .d.ts files through .js specifiers", () => {
    const root = staging(sdk);

    assemblePackage(plan(root));

    expect(readFileSync(join(root, "out/index.d.ts"), "utf8")).toBe(
      'export { greet } from "./greet.js";\n',
    );
    expect(existsSync(join(root, "out/vendor/render/shout.d.ts"))).toBe(false);
  });

  test("copies only what the entries reach", () => {
    const root = staging(sdk);

    const { files } = assemblePackage(plan(root));

    expect(files.toSorted()).toEqual([
      "greet.d.ts",
      "greet.js",
      "index.d.ts",
      "index.js",
      "vendor/render/index.js",
      "vendor/render/shout.js",
    ]);
  });

  test("keeps Node built-ins and declared dependencies as they are", () => {
    const root = staging({
      "packages/sdk/src/index.js":
        'import { readFileSync } from "node:fs";\nimport { Liquid } from "liquidjs";\nexport { readFileSync, Liquid };\n',
      "packages/sdk/src/index.d.ts": 'export type { Template } from "liquidjs";\n',
    });

    assemblePackage(plan(root));

    expect(readFileSync(join(root, "out/index.js"), "utf8")).toContain('from "node:fs"');
    expect(readFileSync(join(root, "out/index.d.ts"), "utf8")).toContain('from "liquidjs"');
  });

  test("leaves imports in comments alone (doc examples name the package itself)", () => {
    const docs =
      '/**\n * import { createLivery } from "liverymail";\n */\nexport {};\n// import "zod"\n';
    const root = staging({
      "packages/sdk/src/index.js": docs,
      "packages/sdk/src/index.d.ts": docs,
    });

    assemblePackage(plan(root));

    expect(readFileSync(join(root, "out/index.d.ts"), "utf8")).toBe(docs);
  });

  test("refuses a reachable import of a package the published package doesn't depend on", () => {
    const root = staging({
      "packages/sdk/src/index.js": "export {};\n",
      "packages/sdk/src/index.d.ts": 'import type { Bundle } from "@livery/contract";\n',
    });

    expect(() => assemblePackage(plan(root))).toThrow(
      'packages/sdk/src/index.d.ts imports "@livery/contract"',
    );
  });
});
