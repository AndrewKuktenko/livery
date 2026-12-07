export interface RateLimit {
  /** Tokens added back each second: the sustained request rate. */
  perSecond: number;
  /** The bucket's size: how many requests may come at once. */
  burst: number;
}

export interface RateLimiter {
  /** Takes a token for `key`; undefined when there was one, else the seconds until there is. */
  take(key: string): number | undefined;
}

/** Buckets kept at most; the least recently used is dropped (it refills to full anyway). */
const MAX_BUCKETS = 10_000;

/**
 * A token bucket per key, in memory: one key can't starve the others. `now` should be monotonic
 * (`performance.now`); a clock that steps back anyway adds no tokens and takes none away.
 */
export function createRateLimiter(limit: RateLimit, now: () => number): RateLimiter {
  const buckets = new Map<string, { tokens: number; at: number }>();
  return {
    take(key) {
      const time = now();
      const bucket = buckets.get(key) ?? { tokens: limit.burst, at: time };
      buckets.delete(key);
      const elapsed = Math.max(0, time - bucket.at);
      bucket.tokens = Math.min(limit.burst, bucket.tokens + (elapsed / 1000) * limit.perSecond);
      bucket.at = time;
      buckets.set(key, bucket);
      if (buckets.size > MAX_BUCKETS) buckets.delete(buckets.keys().next().value!);
      if (bucket.tokens >= 1) {
        bucket.tokens -= 1;
        return undefined;
      }
      return Math.max(1, Math.ceil((1 - bucket.tokens) / limit.perSecond));
    },
  };
}
