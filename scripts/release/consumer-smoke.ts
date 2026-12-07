/**
 * Installs the packed tarballs from `.release/` (run `pnpm release:check` first) into a scratch
 * npm project, the way a customer would, and runs an ESM and a CommonJS consumer against them
 * (`consumer/esm.mjs`, `consumer/cjs.cjs`): each renders and sends a signed snapshot through
 * liverymail, loads the send adapters, and has @liverymail/send-ses sign a request
 * with its installed aws4fetch. The CommonJS one reaches the ESM-only packages
 * through `require(esm)` (docs/adr/0027).
 *
 *   pnpm smoke:consumer                      the consumers run on this Node
 *   pnpm smoke:consumer --node <path>        on another Node binary, such as 20.19 (CI does)
 *
 * Then a CommonJS app that stays on Zod 3, because openai@4 declares `zod@^3` as a peer, installs
 * liverymail and the CLI from scratch the way packages/cli/README.md#an-app-on-zod-3 says (Zod 4
 * as `zod-v4`), with no ERESOLVE, and `livery push`es its `livery.templates.mts` to a stand-in
 * API here. The CLI runs on this Node, since it needs 22.18 or later.
 *
 * The snapshot is signed here with a throwaway key, so the consumers need no network. npm
 * installs liquidjs, nodemailer, aws4fetch, zod and openai only in versions at least a day old,
 * matching the workspace's minimumReleaseAge. Prints one JSON line per consumer; exits non-zero
 * on failure.
 */
import { strict as assert } from "node:assert";
import { execFile, execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { parseArgs, promisify } from "node:util";
import type { Bundle, BundleSnapshot } from "../../packages/contract/src/bundle-types.ts";
import { manifestSigningPayload } from "../../packages/contract/src/signing.ts";

const ROOT = join(import.meta.dirname, "../..");
const RELEASE = join(ROOT, ".release");
const CONSUMERS = join(import.meta.dirname, "consumer");
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

const { values } = parseArgs({ options: { node: { type: "string" } } });
const node = values.node ?? process.execPath;

const tarballs = readdirSync(RELEASE)
  .filter((file) => file.endsWith(".tgz"))
  .map((file) => join(RELEASE, file));
if (tarballs.length === 0) throw new Error("No tarballs in .release/: run `pnpm release:check`");

const project = mkdtempSync(join(tmpdir(), "livery-consumer-"));
try {
  writeFileSync(
    join(project, "package.json"),
    JSON.stringify({ name: "livery-consumer-smoke", private: true }),
  );
  npmInstall(project, tarballs);

  writeSnapshot(project);
  for (const consumer of ["esm.mjs", "cjs.cjs"]) {
    copyFileSync(join(CONSUMERS, consumer), join(project, consumer));
    const output = execFileSync(node, [consumer], {
      cwd: project,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    });
    process.stdout.write(output);
  }
} finally {
  rmSync(project, { recursive: true, force: true });
}

await zod3App();

/** `npm install` in `dir`, taking only versions at least a day old. */
function npmInstall(dir: string, specs: string[]): void {
  execFileSync(
    "npm",
    [
      "install",
      "--no-audit",
      "--no-fund",
      "--ignore-scripts",
      `--before=${new Date(Date.now() - ONE_DAY_MS).toISOString()}`,
      ...specs,
    ],
    { cwd: dir, stdio: ["ignore", "ignore", "inherit"] },
  );
}

/** A `file:` spec for the package `name`'s tarball in .release/. */
function tarball(name: string): string {
  const path = tarballs.find((file) => new RegExp(`^${name}-\\d`).test(basename(file)));
  if (!path) throw new Error(`No ${name} tarball in .release/`);
  return `file:${path}`;
}

/**
 * A CommonJS app on Zod 3 beside openai@4, whose optional peer `zod@^3` makes npm refuse a fresh
 * install with Zod 4 as `zod`. It installs everything at once from its package.json, as a fresh
 * clone would, then pushes its Templates file, which imports Zod 4 as `zod-v4`.
 */
async function zod3App(): Promise<void> {
  const app = mkdtempSync(join(tmpdir(), "livery-zod3-app-"));
  try {
    writeFileSync(
      join(app, "package.json"),
      JSON.stringify({
        name: "livery-zod3-app",
        private: true,
        dependencies: { liverymail: tarball("liverymail"), openai: "^4", zod: "~3.25.0" },
        devDependencies: { "@liverymail/cli": tarball("liverymail-cli"), "zod-v4": "npm:zod@^4.2" },
      }),
    );
    npmInstall(app, []);
    const zod = JSON.parse(readFileSync(join(app, "node_modules/zod/package.json"), "utf8")) as {
      version: string;
    };
    assert.match(zod.version, /^3\./, "the app's own zod must stay at 3");
    writeFileSync(
      join(app, "livery.templates.mts"),
      [
        'import { defineTemplate } from "liverymail";',
        'import { z } from "zod-v4";',
        "",
        "export const welcome = defineTemplate({",
        '  key: "welcome",',
        "  schema: z.object({ name: z.string(), nights: z.number().int().positive() }),",
        '  sample: { name: "Ada", nights: 3 },',
        "});",
        "",
      ].join("\n"),
    );

    // A stand-in for the Livery API: no Templates yet, and every PUT accepted.
    const pushed = new Map<string, { schema: { properties?: object } }>();
    const server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk: Buffer) => (body += chunk.toString()));
      request.on("end", () => {
        const put = /^\/v1\/templates\/([^/]+)$/.exec(request.url ?? "");
        if (request.method === "PUT" && put) pushed.set(put[1]!, JSON.parse(body));
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(request.method === "GET" ? { templates: [] } : {}));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    try {
      // Async, so this process keeps serving the stand-in API while the CLI calls it.
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [join(app, "node_modules/@liverymail/cli/dist/bin.js"), "push", "--json"],
        {
          cwd: app,
          encoding: "utf8",
          env: {
            PATH: process.env.PATH,
            LIVERY_CLI_KEY: "lv_cli_smoke",
            LIVERY_API_URL: `http://127.0.0.1:${port}`,
          },
        },
      );
      assert.deepEqual((JSON.parse(stdout) as { pushed: string[] }).pushed, ["welcome"]);
      assert.deepEqual(Object.keys(pushed.get("welcome")?.schema.properties ?? {}), [
        "name",
        "nights",
      ]);
    } finally {
      server.close();
    }
    console.log(
      JSON.stringify({ consumer: "zod3-app", zod: zod.version, pushed: [...pushed.keys()] }),
    );
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
}

/** A one-Template bundle, signed with a throwaway key the consumers are told to trust. */
function writeSnapshot(dir: string): void {
  const bundle: Bundle = {
    format: 1,
    version: 1,
    default: {
      theme: { senderAddress: "hello@stayline.example" },
      templates: {
        welcome: {
          locales: {
            "en-US": {
              subject: "Welcome, {{ name }}",
              html: "<p>Hi {{ name }}</p>",
              text: "Hi {{ name }}",
            },
          },
        },
      },
    },
  };
  const text = JSON.stringify(bundle);
  const unsigned = {
    format: 1 as const,
    workspace: randomUUID(),
    version: 1,
    sha256: createHash("sha256").update(text).digest("hex"),
  };
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const signature = sign(null, manifestSigningPayload(unsigned), privateKey).toString("base64url");
  const snapshot: BundleSnapshot = {
    manifest: { ...unsigned, keyId: "smoke", signature },
    bundle: text,
  };
  writeFileSync(join(dir, "livery.snapshot.json"), JSON.stringify(snapshot));
  writeFileSync(
    join(dir, "public-keys.json"),
    JSON.stringify({ smoke: publicKey.export({ format: "jwk" }).x }),
  );
}
