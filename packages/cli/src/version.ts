import { createRequire } from "node:module";

/** The CLI's own version, from its package.json (one level above src/ and dist/ alike). */
export function cliVersion(): string {
  return (createRequire(import.meta.url)("../package.json") as { version: string }).version;
}
