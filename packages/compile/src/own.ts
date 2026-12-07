/**
 * `record[key]` only when `record` has `key` itself. Template keys, Slot names and external IDs
 * come from users, and a plain lookup of `constructor` or `toString` would find the shared
 * prototype instead of `undefined`.
 */
export function own<T>(
  record: Readonly<Record<string, T>> | undefined,
  key: string,
): T | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
}
