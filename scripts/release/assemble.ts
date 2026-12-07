/**
 * Builds one published package's dist/ from the emitted workspace (`tsc -p tsconfig.emit.json`
 * writes JS and .d.ts into a staging tree that mirrors the repo). Starting from the package's
 * entries, it follows every import, copies each reached file, and rewrites specifiers:
 *
 *   ./x.ts or ./x.js           → ./x.js (declarations too, so consumers resolve the .d.ts)
 *   a vendored workspace pkg   → ./vendor/<pkg>/..., copied in (private packages aren't on npm)
 *   node:*, declared deps      → unchanged
 *   anything else              → an error naming the file, so nothing broken gets published
 *
 * See docs/adr/0018-published-packages-vendor-workspace-code.md.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";

export interface PackagePlan {
  /** The staging tree's root (.emit). */
  stagingDir: string;
  /** The package's own sources, relative to the repo root, e.g. `packages/sdk/src`. */
  sourceDir: string;
  /** Entry modules relative to `sourceDir`, without extension. */
  entries: string[];
  /** Workspace specifiers to vendor → their module in the staging tree, without extension. */
  vendor: Record<string, string>;
  /** Packages the published package.json depends on. */
  externals: string[];
  /** The package's dist/ (emptied first). */
  outDir: string;
}

/** JS and declarations are followed separately: each has its own import graph. */
const KINDS = [".js", ".d.ts"] as const;

/**
 * Comments and string literals are matched (and kept as they are) so that an import inside a
 * doc example or a string is never followed; otherwise the specifier of `from "x"`,
 * `import("x")` or `import "x"` is captured.
 */
const SPECIFIER =
  /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])([^"']+)\2/g;

export function assemblePackage(plan: PackagePlan): { files: string[] } {
  rmSync(plan.outDir, { recursive: true, force: true });
  const written = new Set<string>();

  for (const ext of KINDS) {
    const queue = plan.entries.map((entry) => posix.join(plan.sourceDir, entry) + ext);
    const seen = new Set<string>();
    while (queue.length > 0) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);

      const from = join(plan.stagingDir, file);
      if (!existsSync(from)) {
        const dir = dirname(from);
        const present = existsSync(dir) ? readdirSync(dir).join(", ") : "(directory missing)";
        throw new Error(`${file} was not emitted. ${posix.dirname(file)} has: ${present}`);
      }
      const out = outputPath(plan, file);
      const source = readFileSync(from, "utf8");
      const text = source.replace(
        SPECIFIER,
        (match, lead?: string, quote?: string, spec?: string) => {
          if (lead === undefined || quote === undefined || spec === undefined) return match;
          const target = resolveSpecifier(plan, file, spec, ext);
          if (target === undefined) return match;
          queue.push(target);
          return `${lead}${quote}${relativeSpecifier(out, outputPath(plan, target))}${quote}`;
        },
      );
      mkdirSync(dirname(join(plan.outDir, out)), { recursive: true });
      writeFileSync(join(plan.outDir, out), text);
      written.add(out);
    }
  }
  return { files: [...written] };
}

/** The staging file `spec` points at, or undefined to leave it unchanged. */
function resolveSpecifier(
  plan: PackagePlan,
  file: string,
  spec: string,
  ext: string,
): string | undefined {
  if (spec.startsWith(".")) {
    return posix.join(posix.dirname(file), spec).replace(/\.(ts|js)$/, "") + ext;
  }
  const vendored = plan.vendor[spec];
  if (vendored !== undefined) return vendored + ext;
  if (spec.startsWith("node:")) return undefined;
  if (plan.externals.some((name) => spec === name || spec.startsWith(`${name}/`))) {
    return undefined;
  }
  throw new Error(`${file} imports "${spec}", which the published package doesn't depend on`);
}

/** A file's path inside dist/: its own sources at the root, vendored ones under vendor/. */
function outputPath(plan: PackagePlan, file: string): string {
  if (file.startsWith(`${plan.sourceDir}/`)) return file.slice(plan.sourceDir.length + 1);
  const vendored = /^packages\/([^/]+)\/src\/(.+)$/.exec(file);
  if (!vendored) throw new Error(`Can't place ${file} in the package`);
  return `vendor/${vendored[1]}/${vendored[2]}`;
}

function relativeSpecifier(from: string, to: string): string {
  const path = posix.relative(posix.dirname(from), to).replace(/\.d\.ts$/, ".js");
  return path.startsWith(".") ? path : `./${path}`;
}
