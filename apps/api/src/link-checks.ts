/**
 * The `links` publish check's fetches (docs/adr/0058): whether a link's page is there, asked of
 * the public internet through `fetchPublic` with a HEAD, then a GET when a site won't answer
 * HEAD. An answer is kept for 10 minutes, so the review's check run ("Ready to send?") and the
 * publish right after it fetch each link once, and a link in many emails is fetched once.
 */
import type { CheckOptions, LinkOutcome } from "@livery/compile";
import {
  fetchPublic,
  PublicFetchError,
  type PublicFetchOptions,
  type PublicNetwork,
} from "./public-fetch.ts";

export interface LinkCheckerOptions {
  /** How the fetches reach the internet (tests' fixture site). */
  network?: PublicNetwork;
  /** For each fetch, redirects included. 5 seconds by default. */
  timeoutMs?: number;
  /** How long an answer is kept. 10 minutes by default. */
  keepMs?: number;
  /** How long one check run (a publish's, a review's) waits for its links in all. 10 s by default. */
  runTimeoutMs?: number;
}

export interface LinkChecker {
  /** What `url` (an https link) answers. Never throws: a failure is an outcome. */
  check(url: string): Promise<LinkOutcome>;
  /** How long one check run waits for its links in all. */
  readonly runTimeoutMs: number;
}

/**
 * The most fetches at once, so an email with many links can't flood a site or the API, and the
 * most one check run makes at once, so one Workspace's links can't hold every turn.
 */
const AT_ONCE = 16;
const AT_ONCE_PER_RUN = 4;
/**
 * The most links one check run fetches. A publish runs its checks holding the Workspace's
 * publish lock, so it, its time limit and `runTimeoutMs` bound how long that is held.
 */
export const MAX_CHECKED_LINKS = 50;
const RUN_TIMEOUT_MS = 10_000;
const KEEP_MS = 10 * 60 * 1000;
const MAX_KEPT = 5000;

export function createLinkChecker(options: LinkCheckerOptions = {}): LinkChecker {
  const kept = new Map<string, { at: number; outcome: Promise<LinkOutcome> }>();
  const keepMs = options.keepMs ?? KEEP_MS;
  const turn = queue(AT_ONCE);
  const fetchOptions: PublicFetchOptions = {
    readBody: false,
    timeoutMs: options.timeoutMs,
    network: options.network,
  };
  return {
    runTimeoutMs: options.runTimeoutMs ?? RUN_TIMEOUT_MS,
    check(url) {
      const now = Date.now();
      const known = kept.get(url);
      if (known && now - known.at < keepMs) return known.outcome;
      const outcome = turn(() => ask(url, fetchOptions));
      if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value!);
      kept.set(url, { at: now, outcome });
      return outcome;
    },
  };
}

/**
 * The publish checks' option for `links` (nothing when this API doesn't check links), for one
 * check run: its first `MAX_CHECKED_LINKS` links are fetched, a few at a time, and one still
 * unanswered `runTimeoutMs` after the run's first counts as not answering in time. A link past
 * the first 50 isn't fetched, and passes.
 */
export function linkCheckOptions(links: LinkChecker | undefined): CheckOptions {
  if (!links) return {};
  const asked = new Map<string, Promise<LinkOutcome>>();
  const turn = queue(AT_ONCE_PER_RUN);
  const late: LinkOutcome = { kind: "unreachable", reason: "timeout" };
  let expired = false;
  let deadline: Promise<LinkOutcome> | undefined;
  const timedOut = () =>
    (deadline ??= new Promise<LinkOutcome>((resolve) => {
      setTimeout(() => {
        expired = true;
        resolve(late);
      }, links.runTimeoutMs).unref?.();
    }));
  return {
    checkLink(url) {
      const known = asked.get(url);
      if (known) return known;
      if (asked.size >= MAX_CHECKED_LINKS) return Promise.resolve({ kind: "ok" });
      // A link still waiting for its turn when the run is over isn't fetched.
      const fetched = turn(() => (expired ? Promise.resolve(late) : links.check(url)));
      const outcome = Promise.race([fetched, timedOut()]);
      asked.set(url, outcome);
      return outcome;
    },
  };
}

/**
 * HEAD first; a site that answers HEAD with an error (some refuse it, 405, or say 404 to it) is
 * asked again with GET, whose answer counts. 404 and 410 say the page isn't there; a 5xx that the
 * site is failing; anything else under 500 (a login page's 401 or 403 too) that it's there.
 */
async function ask(url: string, options: PublicFetchOptions): Promise<LinkOutcome> {
  let status: number;
  try {
    status = (await fetchPublic(url, { ...options, method: "HEAD" })).status;
  } catch (error) {
    if (!(error instanceof PublicFetchError)) throw error;
    if (error.reason !== "network") return unreachable(error);
    status = 0;
  }
  if (status === 0 || status >= 400) {
    try {
      status = (await fetchPublic(url, { ...options, method: "GET" })).status;
    } catch (error) {
      if (!(error instanceof PublicFetchError)) throw error;
      return unreachable(error);
    }
  }
  if (status === 404 || status === 410) return { kind: "missing", status };
  if (status >= 500) return { kind: "failing", status };
  return { kind: "ok" };
}

/** A fetch that didn't get an answer. A link is https and no body is read, so `scheme` and
 * `too_large` can't happen; they'd count as not reached. */
function unreachable({ reason }: PublicFetchError): LinkOutcome {
  return {
    kind: "unreachable",
    reason: reason === "scheme" || reason === "too_large" ? "network" : reason,
  };
}

/** Runs at most `limit` tasks at once, the rest in turn. */
function queue(limit: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    running += 1;
    try {
      return await task();
    } finally {
      running -= 1;
      waiting.shift()?.();
    }
  };
}
