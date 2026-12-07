/**
 * How `livery push` reports a Templates file Node can't load. Node itself loads the file, with
 * type stripping, so these run the real bin in a child process: in-process, Vitest's own
 * module loader would compile what Node refuses. The file fails to load before any request.
 */
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const BIN = fileURLToPath(new URL("../src/bin.ts", import.meta.url));

describe("livery push with a Templates file Node can't load", () => {
  let project: string;
  beforeEach(async () => {
    project = await mkdtemp(join(tmpdir(), "livery-load-"));
  });
  afterEach(() => rm(project, { recursive: true, force: true }));

  async function pushIn(files: Record<string, string>) {
    for (const [name, text] of Object.entries(files)) await writeFile(join(project, name), text);
    const run = spawnSync(process.execPath, [BIN, "push", "--json"], {
      cwd: project,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        HOME: project,
        LIVERY_CLI_KEY: "lv_cli_unused",
        LIVERY_API_URL: "http://127.0.0.1:9",
      },
    });
    const line = run.stderr.trim().split("\n").at(-1)!;
    return {
      status: run.status,
      error: JSON.parse(line).error as { code: string; message: string },
    };
  }

  test("ES module syntax in a CommonJS package says to rename the file to .mts", async () => {
    const { status, error } = await pushIn({
      "package.json": JSON.stringify({ type: "commonjs" }),
      "livery.templates.ts": 'import { z } from "zod";\nexport const schema = z;\n',
    });

    expect(status).toBe(1);
    expect(error.code).toBe("load_failed");
    expect(error.message).toContain("livery.templates.mts");
    expect(error.message).toContain('"type": "module"');
  });

  test("a relative import without its extension says imports need .ts", async () => {
    const { status, error } = await pushIn({
      "livery.templates.ts": 'import { schema } from "./schemas";\nexport { schema };\n',
      "schemas.ts": "export const schema = 1;\n",
    });

    expect(status).toBe(1);
    expect(error.code).toBe("load_failed");
    expect(error.message).toContain("./schemas.ts");
    expect(error.message).toContain("path aliases");
  });

  test("an enum says Node only strips types, and what to use instead", async () => {
    const { status, error } = await pushIn({
      "livery.templates.ts": "export enum Plan { Free, Pro }\n",
    });

    expect(status).toBe(1);
    expect(error.code).toBe("load_failed");
    expect(error.message).toContain("enum");
    expect(error.message).toContain("as const");
    expect(error.message).toContain("--file");
  });
});
