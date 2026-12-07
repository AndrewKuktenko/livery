import {
  WORKSPACE_HEADER,
  type ApiRoutes,
  type SlotUsingVariables,
  type VersionCheck,
} from "@livery/contract";
import { DetailedError, hc, parseResponse } from "hono/client";

/**
 * Hono's typed client over the contract's routes (`ApiRoutes`), on the editor's own origin: the
 * session cookie rides along, and `/v1` is the API (proxied by Vite in development).
 * `inWorkspace` adds the `livery-workspace` header that names the Workspace a request acts in.
 */
export function api(inWorkspace?: string) {
  return hc<ApiRoutes>(window.location.origin, {
    headers: (): Record<string, string> => (inWorkspace ? { [WORKSPACE_HEADER]: inWorkspace } : {}),
  });
}

/**
 * A refused request, with the API's error body. `checks` is set when publish checks failed, and
 * `slots` when a field can't be removed (`variables_in_use`): each text that still uses it.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly checks: VersionCheck[];
  readonly slots: SlotUsingVariables[];
  constructor(
    status: number,
    code: string,
    message: string,
    checks: VersionCheck[] = [],
    slots: SlotUsingVariables[] = [],
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.checks = checks;
    this.slots = slots;
  }
}

/** What a typed call resolves to. */
type TypedResponse = Awaited<Parameters<typeof parseResponse>[0]>;

/** Awaits a typed call and returns its success body, or throws `ApiError`. */
export async function call<T extends TypedResponse>(
  request: Promise<T>,
): ReturnType<typeof parseResponse<T>> {
  try {
    return await parseResponse<T>(request);
  } catch (error) {
    if (!(error instanceof DetailedError)) throw error;
    const detail = error.detail as { data?: { error?: Partial<ApiError> } } | undefined;
    const body = detail?.data?.error;
    throw new ApiError(
      typeof error.statusCode === "number" ? error.statusCode : 0,
      body?.code ?? "unknown",
      body?.message ?? error.message,
      body?.checks ?? [],
      body?.slots ?? [],
    );
  }
}
