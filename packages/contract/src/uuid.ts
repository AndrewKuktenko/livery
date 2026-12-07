/**
 * The one UUID pattern (Workspace, invitation and grant IDs). Either case matches: Postgres reads
 * both and writes lower case, so code that keeps an ID it was handed lowercases it first.
 *
 * No imports, like api-key.ts, which the SDK vendors without Zod.
 */

/** A UUID, unanchored, for building larger patterns; match it with the `i` flag. */
export const UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** A whole string that is a UUID, in either case. */
export const UUID = new RegExp(`^${UUID_PATTERN}$`, "i");

/** Whether `value` is a UUID, in either case. */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}
