/**
 * Runs the examples in packages/cli/README.md (src/cli/): the Templates file loads the way Node
 * loads it for `livery push` (type stripping, in a child process), pushes, and a variable is
 * renamed in the README's three steps against the dev API.
 */
import { spawnSync } from "node:child_process";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from "vitest";
import { startLocalLivery, type LocalLivery } from "./local-livery.ts";

const example = (path: string) => fileURLToPath(new URL(`../src/${path}`, import.meta.url));
const BIN = fileURLToPath(new URL("../../../packages/cli/src/bin.ts", import.meta.url));

let local: LocalLivery;
beforeAll(async () => {
  local = await startLocalLivery();
});
afterAll(() => local.close());

/** Runs the real `livery` bin, so Node itself loads the Templates file. Livery isn't running. */
function liveryBin(args: string[], cwd: string) {
  const run = spawnSync(process.execPath, [BIN, ...args, "--json"], {
    cwd,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      HOME: cwd,
      LIVERY_CLI_KEY: "lv_cli_unused",
      LIVERY_API_URL: "http://127.0.0.1:9",
    },
  });
  return JSON.parse(run.stderr.trim().split("\n").at(-1)!) as { error: { code: string } };
}

describe("the @liverymail/cli README", () => {
  test("the Templates file and its .ts import load under Node's type stripping, and push", async () => {
    const imported = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        "const m = await import(process.argv[1]); console.log(JSON.stringify(Object.keys(m)))",
        example("cli/livery.templates.ts"),
      ],
      { encoding: "utf8" },
    );
    expect(imported.stderr).toBe("");
    expect(JSON.parse(imported.stdout)).toEqual(["bookingUpgraded"]);

    const pushed = await local.cli([
      "push",
      "--json",
      "--file",
      example("cli/livery.templates.ts"),
    ]);
    expect(JSON.parse(pushed.stdout)).toMatchObject({ pushed: ["booking.upgraded"] });
  });

  test("in a CommonJS project the Templates file is livery.templates.mts, which push finds by itself", async () => {
    // Inside this package, so `liverymail` and `zod` resolve as they would in an app.
    const project = await mkdtemp(join(import.meta.dirname, "../.cjs-"));
    try {
      await writeFile(join(project, "package.json"), JSON.stringify({ type: "commonjs" }));
      await copyFile(example("sdk/livery.templates.ts"), join(project, "livery.templates.ts"));
      expect(liveryBin(["push"], project).error.code).toBe("load_failed");

      await rm(join(project, "livery.templates.ts"));
      await copyFile(example("sdk/livery.templates.ts"), join(project, "livery.templates.mts"));
      // Loaded and checked; only the API call fails, as nothing listens there.
      expect(liveryBin(["push"], project).error.code).toBe("unreachable");
    } finally {
      await rm(project, { recursive: true, force: true });
    }
  });

  test("renaming a variable takes the README's steps: expand, move the Slots and publish, contract", async () => {
    // A Workspace of its own: publishing needs every Template it has to be written.
    const own = await startLocalLivery();
    onTestFinished(() => own.close());
    const push = async (file: string) => {
      const { exitCode, stderr } = await own.cli(["push", "--json", "--file", example(file)]);
      return exitCode === 0
        ? "pushed"
        : (JSON.parse(stderr) as { error: { code: string } }).error.code;
    };
    const slot = (path: string, value: string) =>
      own.asCli("PUT", `/v1/templates/guest.welcome/slots/${path}`, { value });
    const publish = async () => expect((await own.asOwner("POST", "/v1/publish")).status).toBe(201);
    await own.asCli("PUT", "/v1/theme/senderAddress", { value: "hello@roomwick.example" });

    expect(await push("cli/rename/before.ts")).toBe("pushed");
    await slot("subject/en-US", "Welcome to Roomwick");
    await slot("body/en-US", "<p>Hi {{ firstName }}</p>");
    await publish();

    // Straight to the new name: refused, since a Slot still reads firstName.
    expect(await push("cli/rename/contract.ts")).toBe("variables_in_use");

    expect(await push("cli/rename/expand.ts")).toBe("pushed");
    await slot("body/en-US", "<p>Hi {{ givenName }}</p>");
    // The published Version still reads firstName until this publish.
    expect(await push("cli/rename/contract.ts")).toBe("variables_in_use");
    await publish();

    expect(await push("cli/rename/contract.ts")).toBe("pushed");
  });
});
