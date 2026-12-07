/**
 * The error answers several routes share, so each refusal reads the same wherever it comes from:
 * a preview the drafts can't render (the Member's, the CLI's, a test send's), a test
 * send Livery won't make, and a rate limit. One literal status per `c.json`, so each matches a
 * response the route's contract declares.
 */
import type { RateLimited } from "@livery/contract";
import type { Context } from "hono";
import { errorBody, type AppEnv } from "../context.ts";
import type { PreviewError } from "../preview.ts";
import type { TestSendError } from "../test-sends.ts";

/** A refused preview: 422 with the publish checks, 400 for bad input, 404 for a missing name. */
export function previewRefused(c: Context<AppEnv>, error: PreviewError) {
  const { status, code, message, checks } = error;
  if (status === 422) return c.json({ error: { code, message, checks } }, 422);
  if (status === 400) return c.json(errorBody(code, message), 400);
  return c.json(errorBody(code, message), 404);
}

/** A rate limit's 429 body, with `Retry-After` set on `c`. */
export function rateLimited(
  c: Context<AppEnv>,
  { retryAfter, message }: { retryAfter?: number; message: string },
): RateLimited {
  const seconds = Math.max(1, retryAfter ?? 1);
  c.header("retry-after", String(seconds));
  return { error: { code: "rate_limited", message, retryAfter: seconds } };
}

/** A test send Livery won't make: 429 over a limit, 403 for the recipient, else 502. */
export function testSendRefused(c: Context<AppEnv>, error: TestSendError) {
  if (error.status === 429) return c.json(rateLimited(c, error), 429);
  if (error.status === 403) return c.json(errorBody(error.code, error.message), 403);
  return c.json(errorBody(error.code, error.message), 502);
}
