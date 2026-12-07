import type { BodyDesign, Drafts } from "@livery/contract";
import { useSyncExternalStore } from "react";
import { api, call } from "./api.ts";
import { designChanges } from "./pages/design-edits.ts";

/**
 * One Template's drafts as they were before "Go back to the live version": each path the
 * discard set back, with its draft value then (null: the draft had removed it), so Undo can
 * write them back through the draft routes.
 */
export type DraftSnapshot = { path: string; value: string | null }[];

/** The paths of `template`'s drafts that differ from what's live, with their draft values. */
export function snapshotOf(drafts: Drafts, template: string): DraftSnapshot {
  const { added, changed, removed } = drafts.changes;
  return [...added, ...changed, ...removed]
    .filter((path) => path.startsWith(`templates/${template}/`))
    .map((path) => ({ path, value: drafts.values[path] ?? null }));
}

/**
 * What going back loses, in words, as the review says each edit: "made text bold, added an image
 * and added a button", then every other text change ("1 text edit"). A design's edits
 * are said as the person made them (a switch to the designer isn't one); more than four are
 * counted.
 */
export function lossInWords(drafts: Drafts, template: string): string {
  const designs = [...designChanges(drafts.changes)].filter(([path]) =>
    path.startsWith(`templates/${template}/`),
  );
  const folded = new Set(designs.flatMap(([, change]) => change.folded));
  const edits = designs.flatMap(([, change]) => change.edits.map((edit) => edit.what));
  const parts: string[] = [];
  if (edits.length > 4) parts.push(counted(edits.length, "change to the design"));
  else parts.push(...edits.map((what) => what.charAt(0).toLowerCase() + what.slice(1)));
  let texts = 0;
  for (const { path } of snapshotOf(drafts, template)) {
    if (folded.has(path)) continue;
    if (path.split("/")[2] === "slots") texts += 1;
  }
  if (texts > 0) parts.push(counted(texts, "text edit"));
  return parts.length > 0 ? joinWords(parts) : "every unpublished change";
}

function counted(n: number, noun: string): string {
  return `${String(n)} ${noun}${n === 1 ? "" : "s"}`;
}

/** "a", "a and b", "a, b and c". */
export function joinWords(words: string[]): string {
  return words.length <= 1
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1)!}`;
}

/** Designs first, then text. */
function writeOrder(path: string): number {
  return path.includes("/body-design") ? 0 : 1;
}

/**
 * Writes a snapshot back: each Body design first (writing one can remove Element Slots it
 * doesn't use, so they come after), then text.
 */
export async function writeBack(workspaceId: string, snapshot: DraftSnapshot): Promise<void> {
  const routes = api(workspaceId).v1.templates[":key"];
  for (const { path, value } of snapshot.toSorted(
    (a, b) => writeOrder(a.path) - writeOrder(b.path),
  )) {
    const [, key = "", kind, slot = "", locale = ""] = path.split("/");
    if (kind === "body-design") {
      const design = routes["body-design"];
      if (value === null) {
        await call(design.$delete({ param: { key } }));
      } else {
        await call(
          design.$put({ param: { key }, json: { design: JSON.parse(value) as BodyDesign } }),
        );
      }
    } else if (kind === "slots") {
      const param = { key, slot, locale };
      const field = routes.slots[":slot"][":locale"];
      if (value === null) await call(field.$delete({ param }));
      else await call(field.$put({ param, json: { value } }));
    }
  }
}

/**
 * The Undo a "Go back to the live version" offers while its toast shows, per Workspace and
 * Template: the designer's own Undo runs it too, once its history (started again with the email
 * as it went back) has nothing left to undo.
 */
const offered = new Map<string, () => void>();
const listeners = new Set<() => void>();

export function offerUndo(workspaceId: string, template: string, run: (() => void) | undefined) {
  const key = `${workspaceId}/${template}`;
  if (run) offered.set(key, run);
  else offered.delete(key);
  for (const listener of listeners) listener();
}

export function useOfferedUndo(workspaceId: string, template: string): (() => void) | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => offered.get(`${workspaceId}/${template}`),
  );
}
