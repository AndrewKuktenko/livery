/**
 * No bundle could be loaded: Livery was unreachable with nothing cached, every bundle offered was
 * rejected, or the snapshot file was unusable. `cause` holds the last underlying failure.
 */
export class NoBundleError extends Error {
  override readonly name = "NoBundleError";

  constructor(cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`No usable Livery bundle is loaded: ${reason}`, { cause });
  }
}

/** What `onError` is told about a failure. Never carries recipient data. */
export type LiveryErrorEvent =
  /** Fetching, verifying or loading a new bundle failed; the last good bundle stays in use. */
  | { type: "poll" }
  /** `send()` couldn't render at all and resolved with a failure result. */
  | { type: "render"; template: string };
