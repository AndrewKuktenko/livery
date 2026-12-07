import type { ValueSource } from "@livery/contract";

/** The values one source sets: Livery's defaults, or the Workspace's own drafts. */
export interface LevelValues {
  source: ValueSource;
  values: Readonly<Record<string, string>>;
}

/** A resolved field: its value, and where it came from. */
export interface FieldResolution {
  value: string;
  source: ValueSource;
}

/**
 * Field by field, the last of `sources` that sets a name wins: pass Livery's defaults, then the
 * Workspace's values. `source` says which it was, so clearing a Workspace value shows the
 * default again.
 */
export function resolveFields(sources: readonly LevelValues[]): Record<string, FieldResolution> {
  const resolved: Record<string, FieldResolution> = {};
  for (const { source, values } of sources) {
    for (const [name, value] of Object.entries(values)) resolved[name] = { value, source };
  }
  return resolved;
}

/** `resolveFields` without the sources: what publish compiles. */
export function resolveValues(sources: readonly LevelValues[]): Record<string, string> {
  return Object.fromEntries(
    Object.entries(resolveFields(sources)).map(([name, { value }]) => [name, value]),
  );
}
