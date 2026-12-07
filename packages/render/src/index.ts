/**
 * The only place Liquid runs. The SDK (send time), the API's publish pipeline (via compile)
 * and the editor preview all render through this module, so a preview always matches what
 * is sent.
 */
export { loadBundle, MissingEntryError, renderEmail } from "./email.ts";
export type {
  EmailAddress,
  LoadedBundle,
  LoadedEntry,
  RenderInput,
  RenderOptions,
  RenderedEmail,
  SenderFields,
} from "./email.ts";
export { renderLayout } from "./layout.ts";
export type { LayoutScope } from "./layout.ts";
export { DEFAULT_LOCALE, localeChain } from "./locale.ts";
export { checkLayoutLiquid, checkSlotLiquid } from "./allowlist.ts";
export type { LiquidProblem } from "./allowlist.ts";
export { slotVariables } from "./variables.ts";
export type { VariablePath } from "./variables.ts";
export { RenderLimitError } from "./engine.ts";
export { RENDER_GLOBALS } from "./filters.ts";
