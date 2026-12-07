/**
 * After `pnpm install --prod`, links into each named package's node_modules the workspace
 * packages it lists as dev dependencies:
 *
 *   node scripts/docker/link-workspace-dev-packages.ts packages/sdk
 *
 * liverymail imports @livery/contract and @livery/render from its sources, but lists them as dev
 * dependencies, because its published dist bundles them (docs/adr/0018). A production install
 * leaves them out, and Node, running the sources (docs/adr/0001), then can't find them. The
 * images that run the SDK's sources call this: apps/render-server/Dockerfile, and
 * apps/api/Dockerfile for the hosted Render server's process group. `pnpm test:render-image`
 * fails without it.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join, relative } from "node:path";

interface Manifest {
  name: string;
  devDependencies?: Record<string, string>;
}

const root = process.cwd();
const manifest = (dir: string) =>
  JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8")) as Manifest;

const workspace = new Map(
  ["apps", "packages"]
    .flatMap((parent) => readdirSync(join(root, parent)).map((name) => join(parent, name)))
    .filter((dir) => existsSync(join(root, dir, "package.json")))
    .map((dir) => [manifest(dir).name, dir]),
);

for (const dir of process.argv.slice(2)) {
  for (const [name, spec] of Object.entries(manifest(dir).devDependencies ?? {})) {
    if (!spec.startsWith("workspace:")) continue;
    const target = workspace.get(name);
    if (target === undefined) throw new Error(`${dir} names ${name}, which isn't in the workspace`);
    const link = join(root, dir, "node_modules", name);
    if (existsSync(link)) continue;
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(relative(dirname(link), join(root, target)), link);
    console.log(`${dir}: linked ${name} (${target})`);
  }
}
