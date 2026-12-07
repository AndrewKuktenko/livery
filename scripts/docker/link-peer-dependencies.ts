/**
 * After `pnpm install --prod`, links into each named package's node_modules the peer dependencies
 * it imports, from the app that installs them:
 *
 *   node scripts/docker/link-peer-dependencies.ts apps/api packages/send-smtp
 *
 * A send adapter names its mail library as a peer dependency (`@liverymail/send-smtp` and nodemailer)
 * and as a dev dependency for its own tests. The API lists the library as a dependency, but Node
 * runs the adapter from its sources (docs/adr/0001) and resolves its imports from the adapter's
 * folder, where a production install put nothing, so the API's machine wouldn't start. Workspace
 * peers (liverymail) are skipped: the adapters import only their types.
 */
import { existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join, relative } from "node:path";

interface Manifest {
  peerDependencies?: Record<string, string>;
}

const root = process.cwd();
const [consumer, ...packages] = process.argv.slice(2);
if (consumer === undefined || packages.length === 0) {
  throw new Error("Usage: link-peer-dependencies.ts <app that installs them> <package>...");
}

for (const dir of packages) {
  const manifest = JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8")) as Manifest;
  for (const [name, spec] of Object.entries(manifest.peerDependencies ?? {})) {
    if (spec.startsWith("workspace:")) continue;
    const link = join(root, dir, "node_modules", name);
    if (existsSync(link)) continue;
    const target = join(root, consumer, "node_modules", name);
    if (!existsSync(target))
      throw new Error(`${dir} needs ${name}, which ${consumer} doesn't install`);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(relative(dirname(link), target), link);
    console.log(`${dir}: linked ${name} (from ${consumer})`);
  }
}
