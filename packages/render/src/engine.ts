import { Liquid, type FS } from "liquidjs";
import { registerLiveryFilters } from "./filters.ts";

/**
 * Engine setup in one place. Liquid that Workspaces write runs inside customers' processes, so these
 * options are a security boundary: see research/STACK.md section 3.10 and
 * docs/adr/0007-slot-liquid-hardening.md before loosening any. Publish also checks every Slot
 * against the allowlist in allowlist.ts; these options are the line behind it.
 *
 * Never pass custom Drops (objects extending liquidjs `Drop`) as data: they bypass
 * `ownPropertyOnly`.
 */

/** Longest template source one `parse()` accepts, in characters. A whole email is far smaller. */
export const PARSE_LIMIT = 1_000_000;
/** Longest one render may take, in milliseconds. A normal email renders in about 1 ms. */
export const RENDER_LIMIT_MS = 500;
/** LiquidJS's allocation budget per render (roughly characters plus array items created). */
export const MEMORY_LIMIT = 10_000_000;

function refuseFileAccess(): never {
  throw new Error(
    "Livery templates can't read files: include, render and layout aren't supported.",
  );
}

/** Every lookup throws, so `include`, `render` and `layout` can never reach the disk. */
const noFiles: FS = {
  exists: refuseFileAccess,
  existsSync: refuseFileAccess,
  readFile: refuseFileAccess,
  readFileSync: refuseFileAccess,
  resolve: refuseFileAccess,
  contains: refuseFileAccess,
  containsSync: refuseFileAccess,
};

const baseOptions = {
  ownPropertyOnly: true,
  strictFilters: true,
  relativeReference: false,
  fs: noFiles,
  parseLimit: PARSE_LIMIT,
  renderLimit: RENDER_LIMIT_MS,
  memoryLimit: MEMORY_LIMIT,
  // Never the host's: dates show in UTC unless a render names its time zone (filters.ts), and
  // month and day names are English, as in Ruby's strftime.
  timezoneOffset: 0,
  locale: "en-US",
} as const;

/**
 * Send-time engines are lenient about undefined variables, but publish checks render with
 * `strictVariables` per call. `lenientIf` keeps optional variables usable there: an undefined
 * variable alone in `if`/`unless` or before `default` doesn't fail the check.
 */
const sendOptions = { ...baseOptions, lenientIf: true } as const;

/** For HTML bodies: every `{{ output }}` is HTML-escaped unless piped through `| raw`. */
export const htmlEngine: Liquid = new Liquid({ ...sendOptions, outputEscape: "escape" });
registerLiveryFilters(htmlEngine);

/** For plain text such as subject lines and text bodies: no escaping. */
export const textEngine: Liquid = new Liquid({ ...sendOptions });
registerLiveryFilters(textEngine);

/** For publish-time Layout rendering: escaped like HTML, and every variable must exist. */
export const layoutEngine: Liquid = new Liquid({
  ...baseOptions,
  outputEscape: "escape",
  strictVariables: true,
});
registerLiveryFilters(layoutEngine);

/** A render or parse stopped by one of the limits above. Retrying the same input won't help. */
export class RenderLimitError extends Error {
  override name = "RenderLimitError";
}

/** Rethrows LiquidJS's limit failures ("... limit exceeded") as `RenderLimitError`. */
export function asLimitError(error: unknown): unknown {
  if (error instanceof Error && error.message.includes("limit exceeded")) {
    return new RenderLimitError(error.message, { cause: error });
  }
  return error;
}
