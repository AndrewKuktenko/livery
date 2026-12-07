import { z } from "@hono/zod-openapi";

/**
 * The parts of the drafts a Selected publish takes (docs/adr/0047), as the Publish review lists
 * them: each named Template's drafts (its definition, Slots and Body design), the Theme's, the
 * Layout's with its Shared Slots, and the Workspace details. Every other draft stays a draft. A Selected rollback goes
 * back on the same parts, and a publish request may ask for them alone (docs/adr/0053).
 */
export const PublishSelection = z
  .strictObject({
    templates: z.array(z.string().min(1).max(200)).max(500).default([]),
    theme: z.boolean().default(false),
    layout: z.boolean().default(false),
    /** The Workspace details (`details/{key}`, docs/adr/0056). */
    details: z.boolean().default(false),
    /**
     * Some of the Workspace details by key, when `details` is false: those an email's publish
     * takes along because the email shows them (docs/adr/0074).
     */
    detailFields: z.array(z.string().min(1).max(64)).max(100).optional(),
    /**
     * Saved sections by ID (`sections/{id}`, docs/adr/0066): their Elements reach every live
     * email that holds them synced. A Template's first publish takes the sections it holds that
     * aren't live yet without them being named.
     */
    sections: z.array(z.string().min(1).max(40)).max(500).optional(),
  })
  .openapi("PublishSelection");

export type PublishSelection = z.infer<typeof PublishSelection>;

/** Whether a draft path belongs to one of the parts `selection` chose. */
export function inSelection(selection: PublishSelection): (path: string) => boolean {
  const templates = new Set(selection.templates);
  const sections = new Set(selection.sections ?? []);
  const details = new Set(selection.detailFields ?? []);
  return (path) => {
    const [kind = "", key = ""] = path.split("/");
    if (kind === "templates") return templates.has(key);
    if (kind === "theme") return selection.theme;
    if (kind === "layout") return selection.layout;
    if (kind === "details") return selection.details || details.has(key);
    if (kind === "sections") return sections.has(key);
    return false;
  };
}

/**
 * Only the paths of `source` (draft path → value) in the parts `selection` chose: what a Selected
 * publish takes from the drafts. Two of these being equal means those parts' drafts are the same.
 */
export function selectedPaths(
  source: Readonly<Record<string, string>>,
  selection: PublishSelection,
): Record<string, string> {
  const chosen = inSelection(selection);
  return Object.fromEntries(Object.entries(source).filter(([path]) => chosen(path)));
}

/**
 * A fingerprint of some drafts (draft path → value): SHA-256 over their paths and values in path
 * order, as lowercase hex. A Publish review sends the one of what it showed as `expected`, so a
 * publish never takes drafts nobody reviewed (docs/adr/0074).
 */
export async function draftsDigest(source: Readonly<Record<string, string>>): Promise<string> {
  const entries = Object.entries(source).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const bytes = new TextEncoder().encode(JSON.stringify(entries));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
