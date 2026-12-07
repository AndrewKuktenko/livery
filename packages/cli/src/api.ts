import { HOSTED_API_URL, readKeyText, WORKSPACE_HEADER, type ErrorBody } from "@livery/contract";
import { readCredentials } from "./credentials.ts";
import { CliError } from "./errors.ts";

/** How every command reaches the Livery API. */
export interface ApiConnection {
  baseUrl: string;
  apiKey: string;
  fetch: typeof fetch;
  /**
   * The Workspace every request names (its ID or slug), sent as the `livery-workspace` header:
   * how an Account developer key, which works in every Workspace of its Account, says which.
   * A Workspace's own key needs none.
   */
  workspace?: string;
}

/**
 * The key and API URL every command uses: LIVERY_CLI_KEY (or, as before it, LIVERY_API_KEY)
 * and LIVERY_API_URL when set, else what `livery login` stored. The key is a developer key
 * (`lv_live_developer_...`, or `lv_cli_...` from before v3) made on the editor's Keys page; an
 * app's send key is refused here. LIVERY_WORKSPACE (or `--workspace`, which sets it) names the
 * Workspace for an Account developer key.
 */
export async function apiConnection(
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch,
): Promise<ApiConnection> {
  const stored = await readCredentials(env);
  const [apiKey, source] = env.LIVERY_CLI_KEY
    ? [env.LIVERY_CLI_KEY, "LIVERY_CLI_KEY"]
    : env.LIVERY_API_KEY
      ? [env.LIVERY_API_KEY, "LIVERY_API_KEY"]
      : [stored?.apiKey, "the key `livery login` stored"];
  if (!apiKey) {
    throw new CliError(
      "missing_api_key",
      "Run `livery login` or set LIVERY_CLI_KEY to a developer key (lv_live_developer_...) from the editor's Keys page.",
    );
  }
  refuseSendKey(apiKey, source);
  const baseUrl = env.LIVERY_API_URL ?? stored?.apiUrl ?? HOSTED_API_URL;
  const workspace = env.LIVERY_WORKSPACE || undefined;
  return { apiKey, baseUrl, fetch: fetchImpl, ...(workspace && { workspace }) };
}

/**
 * The CLI drafts and previews, which a send key (`lv_live_send_...` or `lv_sdk_...`, an app's
 * key for published bundles) can't, so it's refused before Livery is asked. `source` says where
 * it came from.
 */
export function refuseSendKey(apiKey: string, source: string): void {
  if (readKeyText(apiKey)?.kind !== "send") return;
  throw new CliError(
    "forbidden",
    `${source} is a send key, which only reads published bundles for your app. The CLI needs a developer key (lv_live_developer_...): make one on the editor's Keys page.`,
  );
}

/**
 * Calls the API with the key and returns the parsed JSON body. `body` goes as JSON, or as a
 * multipart form when it's `FormData`. A non-2xx response throws a `CliError` carrying the API's
 * error code, message and any extra fields (such as `checks`).
 */
export async function request<T>(
  api: ApiConnection,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const text = await requestText(api, method, path, body);
  return (text ? JSON.parse(text) : undefined) as T;
}

/**
 * `request()`, but returns the response body's exact text, for callers that must keep the
 * bytes as sent (a bundle file's hash is checked against them, ADR 0008).
 */
export async function requestText(
  api: ApiConnection,
  method: string,
  path: string,
  body?: unknown,
): Promise<string> {
  let response: Response;
  // A form (an image upload) goes as multipart, with the boundary fetch writes for it.
  const json = body !== undefined && !(body instanceof FormData);
  try {
    response = await api.fetch(apiUrl(api.baseUrl, path), {
      method,
      headers: {
        authorization: `Bearer ${api.apiKey}`,
        accept: "application/json",
        ...(api.workspace === undefined ? {} : { [WORKSPACE_HEADER]: api.workspace }),
        ...(json ? { "content-type": "application/json" } : {}),
      },
      body: body instanceof FormData ? body : json ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(
      "unreachable",
      `Couldn't reach Livery at ${api.baseUrl} (${networkReason(error)}). ${WHERE_THE_URL_COMES_FROM}`,
    );
  }
  const text = await response.text();
  if (!response.ok) {
    const failure = parseJson(text) as ErrorBody | undefined;
    const { code, message, ...details } = failure?.error ?? {};
    throw new CliError(
      code ?? "http_error",
      message ?? `Livery returned ${response.status} for ${method} ${path}`,
      details,
    );
  }
  return text;
}

const WHERE_THE_URL_COMES_FROM =
  "Check the URL: it comes from --api-url, LIVERY_API_URL or what `livery login` stored.";

/**
 * `path` under the API's URL, keeping any path the URL has (an API served under `/livery/`
 * gets `/livery/v1/...`, where `new URL(path, base)` would drop it).
 */
function apiUrl(baseUrl: string, path: string): URL {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    base = new URL("invalid:");
  }
  if (base.protocol !== "http:" && base.protocol !== "https:") {
    throw new CliError(
      "invalid_api_url",
      `"${baseUrl}" isn't an http or https URL. Write the whole URL, such as http://localhost:8787. ${WHERE_THE_URL_COMES_FROM}`,
    );
  }
  return new URL(`${base.pathname.replace(/\/+$/, "")}${path}`, base);
}

/** Why fetch failed, such as `ECONNREFUSED` or `ENOTFOUND`: undici hides it in `cause`. */
function networkReason(error: unknown): string {
  const cause = (error as { cause?: { code?: unknown; message?: unknown } }).cause;
  if (typeof cause?.code === "string") return cause.code;
  if (typeof cause?.message === "string") return cause.message;
  return error instanceof Error ? error.message : String(error);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
