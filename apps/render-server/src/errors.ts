import type { RenderErrorBody, RenderErrorCode } from "@livery/contract";
import { LiquidError, UndefinedVariableError } from "liquidjs";
import { MissingEntryError, NoBundleError, RenderLimitError } from "liverymail";

/** Each error code's HTTP status (`invalid_data` is 400 instead for a body that isn't valid). */
const STATUS = {
  unauthorized: 401,
  invalid_data: 422,
  template_not_found: 404,
  payload_too_large: 413,
  render_failed: 422,
  rate_limited: 429,
  workspace_required: 400,
  workspace_mismatch: 403,
  no_bundle: 503,
  not_found: 404,
  internal: 500,
} as const satisfies Record<RenderErrorCode, number>;

/** A failure with a stable code; `app.onError` answers it as JSON. */
export class RenderServerError extends Error {
  readonly code: RenderErrorCode;
  readonly status: number;
  /** Extra response headers, such as `Retry-After`. */
  readonly headers: Record<string, string>;

  constructor(
    code: RenderErrorCode,
    message: string,
    options: { status?: number; headers?: Record<string, string> } = {},
  ) {
    super(message);
    this.code = code;
    this.status = options.status ?? STATUS[code];
    this.headers = options.headers ?? {};
  }

  get body(): RenderErrorBody {
    return { error: { code: this.code, message: this.message } };
  }
}

/**
 * What a `render()` rejection means for the caller. The messages are the SDK's: they name the
 * Template, variable or Liquid problem, never the data.
 */
export function renderFailure(error: unknown): RenderServerError {
  if (error instanceof RenderServerError) return error;
  if (error instanceof NoBundleError) return new RenderServerError("no_bundle", error.message);
  if (error instanceof MissingEntryError) {
    return new RenderServerError("template_not_found", error.message);
  }
  // Strict mode's own refusals: a variable the data lacks, a locale that isn't a locale tag.
  if (error instanceof UndefinedVariableError || error instanceof RangeError) {
    return new RenderServerError("invalid_data", error.message);
  }
  // The email failed to render: a Liquid error, or a render limit (ADR 0007).
  if (error instanceof RenderLimitError || error instanceof LiquidError) {
    return new RenderServerError("render_failed", error.message);
  }
  return new RenderServerError("internal", "Internal error");
}
