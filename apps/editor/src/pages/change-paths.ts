import type { VersionDiff } from "@livery/contract";
import { designChanges } from "./design-edits.ts";

// Which draft paths a diff changes, and how many changes they count as. Apart from
// `version-diff.tsx`, which draws them, so the header's change count loads without it.

/**
 * The paths that read as part of another change: a new Element's text (part of its addition,
 * a switch to the designer's included), and the Layout's change that only places new footer
 * lines.
 */
export function foldedPaths(diff: VersionDiff): ReadonlySet<string> {
  const folded = new Set([...designChanges(diff).values()].flatMap((change) => change.folded));
  const lines = footerLinesPlaced(diff);
  if (lines.size > 0) folded.add("layout");
  return folded;
}

/**
 * Every path a diff adds, changes or removes, as changes count: folded ones left out, and a
 * design that changes nothing a recipient sees (the designer's copy of the live text, as it
 * was) too.
 */
export function changedPaths(diff: VersionDiff): string[] {
  const folded = foldedPaths(diff);
  const designs = designChanges(diff);
  return [...diff.added, ...diff.changed, ...diff.removed].filter(
    (path) => !folded.has(path) && designs.get(path)?.edits.length !== 0,
  );
}

/**
 * How many edits `paths` (from `changedPaths`) are, as a person counts them: each Element a
 * design adds, removes, moves or restyles is one, as is each other path.
 */
export function countChanges(diff: VersionDiff, paths: readonly string[]): number {
  const designs = designChanges(diff);
  return paths.reduce((sum, path) => sum + (designs.get(path)?.edits.length ?? 1), 0);
}

/**
 * The Shared Slots added in `diff` whose only other change is the Layout placing them (Add a line
 * puts `{{ slot.<name> }}` under the footer): the Layout's change is theirs, not one of its own.
 * A Layout first stored by that placing (no draft before: Livery's starting Layout) counts when,
 * without those lines, it places none of them.
 */
export function footerLinesPlaced(diff: VersionDiff): ReadonlySet<string> {
  const layout = diff.values.layout;
  const first = diff.added.includes("layout") && layout?.before === null;
  if (!(diff.changed.includes("layout") || first) || !layout?.after) return new Set();
  const added = new Set(
    diff.added.flatMap((path) => {
      const match = /^layout\/slots\/([^/]+)\/[^/]+$/.exec(path);
      return match?.[1] ? [match[1]] : [];
    }),
  );
  let after = layout.after;
  for (const name of added) {
    after = after.replace(
      new RegExp(`\\n[ \\t]*<mj-text[^>\\n]*>\\{\\{ slot\\.${name} \\}\\}</mj-text>`),
      "",
    );
  }
  const unchanged = first
    ? [...added].every((name) => !after.includes(`slot.${name}`))
    : after === layout.before;
  return added.size > 0 && unchanged ? added : new Set();
}

/** Whether a draft path is the Brand's: the Theme, the Layout code and its own Slots. */
export function isLookAndFeel(path: string): boolean {
  return path.startsWith("theme/") || path === "layout" || path.startsWith("layout/");
}
