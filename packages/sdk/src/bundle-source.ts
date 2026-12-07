import type { BundleManifest } from "@livery/contract/bundle-types";

export interface BundleSource {
  apiKey: string;
  /** The Workspace an Account send key names on every request (`?workspace=`), by ID or slug. */
  workspace?: string;
  baseUrl: string;
  fetch: typeof fetch;
  /** How long one request, body included, may take before it's aborted. */
  timeoutMs: number;
}

/** Long enough for a slow network, short enough that a stuck API can't hold a send for long. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

export type ManifestResponse =
  { changed: false } | { changed: true; manifest: BundleManifest; etag: string | undefined };

/** GETs the manifest. With an ETag, a 304 comes back as `{ changed: false }`. */
export function fetchManifest(
  source: BundleSource,
  etag: string | undefined,
): Promise<ManifestResponse> {
  return get(source, "/v1/bundle", etag ? { "if-none-match": etag } : {}, async (response) => {
    if (response.status === 304) return { changed: false };
    return {
      changed: true,
      manifest: (await response.json()) as BundleManifest,
      etag: response.headers.get("etag") ?? undefined,
    };
  });
}

/** GETs a content-addressed bundle file as its exact text, so its hash can be checked. */
export function fetchBundleFile(source: BundleSource, sha256: string): Promise<string> {
  return get(source, `/v1/bundle/files/${sha256}`, {}, (response) => response.text());
}

/** POSTs a batch of alert events. Rejects on any failure; the caller drops the batch. */
export function postAlerts(source: BundleSource, events: unknown[]): Promise<void> {
  const init = {
    headers: { authorization: `Bearer ${source.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ events }),
  };
  return request(source, "POST", "/v1/alerts", init, async (response, url) => {
    if (!response.ok) throw await refusal(response, "POST", url);
  });
}

function get<T>(
  source: BundleSource,
  path: string,
  headers: Record<string, string>,
  read: (response: Response) => Promise<T>,
): Promise<T> {
  const init = {
    headers: { authorization: `Bearer ${source.apiKey}`, accept: "application/json", ...headers },
  };
  return request(source, "GET", path, init, async (response, url) => {
    if (!response.ok && response.status !== 304) throw await refusal(response, "GET", url);
    return read(response);
  });
}

/**
 * The API's own explanation (`{ error: { message } }`), or the start of whatever else answered,
 * such as a proxy's error page. 401 and 403 mean the key: revoked, mistyped or not a send key.
 */
async function refusal(response: Response, method: string, url: URL): Promise<Error> {
  const body = await response.text().catch(() => "");
  let explanation = body.trim().slice(0, 200);
  try {
    const { error } = JSON.parse(body) as { error?: { message?: unknown } };
    if (typeof error?.message === "string") explanation = error.message;
  } catch {
    // Not the API's error body.
  }
  let message = `Livery answered ${response.status} for ${method} ${url.href}`;
  if (explanation) message += `: ${explanation}`;
  if (response.status === 401 || response.status === 403) {
    message += `${/[.!?]$/.test(message) ? "" : "."} Check the send key; it may have been revoked.`;
  }
  return new Error(message);
}

/** Node's `fetch` rejects with "fetch failed"; the reason (ECONNREFUSED, ENOTFOUND) is its cause. */
function unreachable(url: URL, error: unknown): Error {
  const cause =
    error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined;
  const reason =
    typeof cause?.code === "string"
      ? cause.code
      : error instanceof Error
        ? error.message
        : String(error);
  return new Error(
    `Couldn't reach Livery at ${url.href} (${reason}). Check baseUrl and the network.`,
    {
      cause: error,
    },
  );
}

/** `path` below `baseUrl`, keeping any path prefix: `https://x/livery` + `/v1/bundle`. */
function endpoint(baseUrl: string, path: string): URL {
  const url = new URL(baseUrl);
  url.pathname = url.pathname.replace(/\/+$/, "") + path;
  url.search = "";
  url.hash = "";
  return url;
}

/**
 * Makes one request and reads its body, giving up after `source.timeoutMs`. The request is
 * aborted, and the race also covers a custom `fetch` that ignores its signal, so a Livery API
 * that accepts a connection but never answers can't hold a poll, and the sends waiting on it,
 * for longer than the timeout.
 */
async function request<T>(
  source: BundleSource,
  method: "GET" | "POST",
  path: string,
  init: RequestInit,
  read: (response: Response, url: URL) => Promise<T>,
): Promise<T> {
  const url = endpoint(source.baseUrl, path);
  if (source.workspace !== undefined) url.searchParams.set("workspace", source.workspace);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new DOMException(
        `Livery didn't answer ${method} ${url.href} within ${source.timeoutMs} ms`,
        "TimeoutError",
      );
      controller.abort(error);
      reject(error);
    }, source.timeoutMs);
    // A pending request's timer alone must not keep the host process alive.
    timer.unref?.();
  });
  try {
    return await Promise.race([
      source.fetch(url, { ...init, method, signal: controller.signal }).then(
        (response) => read(response, url),
        (error: unknown) => {
          throw unreachable(url, error);
        },
      ),
      timedOut,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
