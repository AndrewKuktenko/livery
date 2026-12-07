/**
 * `pnpm smoke:staging`'s Render server step: the deployment's hosted Render server is up and
 * renders, with the smoke test's SDK key, the Version the smoke test just published.
 * scripts/test/render-server-check.test.ts runs it against a Render server in memory.
 */
import type { RenderRequest, RenderResult } from "../../packages/contract/src/render-api.ts";

export interface RenderServerTarget {
  /** The Render server's origin, e.g. https://livery-staging.fly.dev:8788. */
  renderUrl: string;
  sdkKey: string;
  fetch: typeof fetch;
}

export interface ExpectedRender {
  request: RenderRequest;
  /** The subject the published Version renders for `request`. */
  subject: string;
  version: number;
}

/** Checks `/healthz`, then renders `request`; throws, naming the call, unless it's `expected`. */
export async function checkRenderServer(
  target: RenderServerTarget,
  expected: ExpectedRender,
): Promise<Pick<RenderResult, "subject" | "version">> {
  const base = target.renderUrl.replace(/\/+$/, "");
  const health = await call(target, "GET", `${base}/healthz`);
  if (health.status !== 200) throw failure("GET", `${base}/healthz`, health.status, health.body);

  const rendered = await call(target, "POST", `${base}/v1/render`, expected.request);
  if (rendered.status !== 200) {
    throw failure("POST", `${base}/v1/render`, rendered.status, rendered.body);
  }
  const { subject, version } = rendered.body as RenderResult;
  if (subject !== expected.subject || version !== expected.version) {
    throw new Error(
      `POST ${base}/v1/render rendered Version ${version}, ${JSON.stringify(subject)}; expected Version ${expected.version}, ${JSON.stringify(expected.subject)}`,
    );
  }
  return { subject, version };
}

async function call(
  target: RenderServerTarget,
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  let response: Response;
  try {
    response = await target.fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${target.sdkKey}`,
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch (error) {
    throw new Error(`${method} ${url}: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
  const text = await response.text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Not JSON: reported as text.
  }
  return { status: response.status, body: parsed };
}

function failure(method: string, url: string, status: number, body: unknown): Error {
  const error = (body as { error?: { code?: string; message?: string } } | null)?.error;
  const detail = error?.code ? `${error.code}: ${error.message}` : JSON.stringify(body);
  return new Error(`${method} ${url}: ${status} ${detail}`);
}
