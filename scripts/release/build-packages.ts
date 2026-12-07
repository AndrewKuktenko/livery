/**
 * Builds, packs and checks the published packages (liverymail, @liverymail/cli, the send adapters
 * @liverymail/send-smtp, @liverymail/send-mailgun, @liverymail/send-ses, @liverymail/send-resend and
 * @liverymail/send-sendgrid):
 *
 *   1. `tsc -p tsconfig.emit.json` emits JS and .d.ts for them into .emit/
 *   2. assemble.ts copies what each package reaches into its dist/, vendoring private
 *      workspace code: @livery/render and Zod-free parts of @livery/contract into liverymail,
 *      @livery/contract and @livery/mcp into the CLI
 *   3. `pnpm pack` into .release/ (pnpm applies publishConfig and rewrites workspace:*)
 *   4. publint --strict and attw (esm-only profile) on each tarball, and gate.ts's tarball
 *      checks (a README.md is packed)
 *   5. imports the built SDK and runs the CLI's built bin as a smoke test
 *
 *   pnpm release:check                 the checks CI runs on every push
 *   pnpm release:check --tag v1.2.0    also the release gate (gate.ts) before publishing
 *
 * Prints the tarball paths as JSON. Exits non-zero on the first failing step.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { assemblePackage, type PackagePlan } from "./assemble.ts";
import { releaseProblems, tarballProblems } from "./gate.ts";

const ROOT = join(import.meta.dirname, "../..");
const STAGING = join(ROOT, ".emit");
const RELEASE = join(ROOT, ".release");
const BIN = join(ROOT, "node_modules/.bin");

interface Published {
  dir: string;
  plan: Omit<PackagePlan, "stagingDir" | "externals" | "outDir">;
}

const PACKAGES: Published[] = [
  {
    dir: "packages/sdk",
    plan: {
      sourceDir: "packages/sdk/src",
      entries: ["index"],
      vendor: {
        "@livery/render": "packages/render/src/index",
        "@livery/contract/signing": "packages/contract/src/signing",
        "@livery/contract/bundle-types": "packages/contract/src/bundle-types",
        "@livery/contract/api-key": "packages/contract/src/api-key",
        "@livery/contract/alert-types": "packages/contract/src/alert-types",
        "@livery/contract/locale": "packages/contract/src/locale",
      },
    },
  },
  {
    dir: "packages/cli",
    plan: {
      sourceDir: "packages/cli/src",
      entries: ["index", "bin"],
      // The MCP tools (shared with the API's remote server) validate tool input with the
      // contract's Zod schemas at runtime.
      vendor: {
        "@livery/contract": "packages/contract/src/index",
        "@livery/mcp": "packages/mcp/src/index",
      },
    },
  },
  // The adapters import only types from liverymail, a peer dependency, and vendor nothing
  // (@liverymail/send-ses depends on aws4fetch).
  {
    dir: "packages/send-smtp",
    plan: { sourceDir: "packages/send-smtp/src", entries: ["index"], vendor: {} },
  },
  {
    dir: "packages/send-mailgun",
    plan: { sourceDir: "packages/send-mailgun/src", entries: ["index"], vendor: {} },
  },
  {
    dir: "packages/send-ses",
    plan: { sourceDir: "packages/send-ses/src", entries: ["index"], vendor: {} },
  },
  {
    dir: "packages/send-resend",
    plan: { sourceDir: "packages/send-resend/src", entries: ["index"], vendor: {} },
  },
  {
    dir: "packages/send-sendgrid",
    plan: { sourceDir: "packages/send-sendgrid/src", entries: ["index"], vendor: {} },
  },
];

const { values } = parseArgs({ options: { tag: { type: "string" } } });

function run(command: string, args: string[], cwd = ROOT): string {
  return execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
}

function manifest(dir: string): {
  name: string;
  version: string;
  dependencies?: object;
  peerDependencies?: object;
} {
  return JSON.parse(readFileSync(join(ROOT, dir, "package.json"), "utf8"));
}

rmSync(STAGING, { recursive: true, force: true });
rmSync(RELEASE, { recursive: true, force: true });
mkdirSync(RELEASE);
// tsc writes its diagnostics to stdout: show them, so a missing file below has a reason beside it.
process.stdout.write(run(join(BIN, "tsc"), ["-p", "tsconfig.emit.json"]));

const tarballs: string[] = [];
for (const pkg of PACKAGES) {
  assemblePackage({
    ...pkg.plan,
    stagingDir: STAGING,
    externals: Object.keys({
      ...manifest(pkg.dir).dependencies,
      ...manifest(pkg.dir).peerDependencies,
    }),
    outDir: join(ROOT, pkg.dir, "dist"),
  });
  const before = new Set(readdirSync(RELEASE));
  run("pnpm", ["pack", "--pack-destination", RELEASE], join(ROOT, pkg.dir));
  const tarball = readdirSync(RELEASE).find((file) => !before.has(file));
  if (!tarball) throw new Error(`pnpm pack wrote nothing for ${pkg.dir}`);
  const path = join(RELEASE, tarball);
  run(join(BIN, "publint"), [path, "--strict"]);
  run(join(BIN, "attw"), [path, "--profile", "esm-only"]);
  const packed = run("tar", ["tzf", path]).split("\n").filter(Boolean);
  const problems = tarballProblems(manifest(pkg.dir).name, packed);
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  tarballs.push(path);
}

// Smoke test: the built SDK loads with its vendored code, and the built CLI runs.
const sdk = (await import(pathToFileURL(join(ROOT, "packages/sdk/dist/index.js")).href)) as {
  createLivery: unknown;
  LIVERY_PUBLIC_KEYS: Readonly<Record<string, string>>;
};
if (typeof sdk.createLivery !== "function") throw new Error("Built liverymail has no createLivery");
const builtCli = (args: string[]) =>
  spawnSync(process.execPath, [join(ROOT, "packages/cli/dist/bin.js"), ...args], {
    encoding: "utf8",
    env: { PATH: process.env.PATH },
  });
const cli = builtCli(["snapshot", "--json"]);
if (cli.status !== 1 || !(JSON.parse(cli.stderr) as { error?: unknown }).error) {
  throw new Error(`Built CLI didn't run: ${cli.stderr}`);
}
// --version reads package.json from beside dist/, so check it found the right one.
const cliVersion = builtCli(["--version"]).stdout.trim();
if (cliVersion !== manifest("packages/cli").version) {
  throw new Error(`Built CLI reports version "${cliVersion}"`);
}

if (values.tag !== undefined) {
  const problems = releaseProblems({
    tag: values.tag,
    packages: PACKAGES.map((pkg) => manifest(pkg.dir)),
    publicKeys: sdk.LIVERY_PUBLIC_KEYS,
  });
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
}

console.log(JSON.stringify({ tarballs }));
