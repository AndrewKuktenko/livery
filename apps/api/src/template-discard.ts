/**
 * "Discard changes" for one Template: its drafts (Slots and its Body design) go back to the published Version's, as a rollback with `resetDrafts` does for the
 * whole Workspace (draft-reset.ts). The Theme, the Layout and Shared Slots are every Template's,
 * so they stay.
 */
import { and, eq } from "drizzle-orm";
import { withWorkspace, type Database } from "./db/client.ts";
import { templates } from "./db/schema.ts";
import { resetDrafts } from "./draft-reset.ts";
import { readSource, readVersion, type Author } from "./versions.ts";

/**
 * The draft paths set back, to the published Version's values or to `version`'s; "template" or
 * "version" when the Workspace has no such one.
 */
export async function discardTemplate(
  db: Database,
  workspaceId: string,
  key: string,
  author: Author,
  version?: number,
): Promise<string[] | "template" | "version"> {
  return withWorkspace(db, workspaceId, async (tx) => {
    const [template] = await tx
      .select({ key: templates.key })
      .from(templates)
      .where(and(eq(templates.workspaceId, workspaceId), eq(templates.key, key)));
    if (!template) return "template";
    const drafts = await readSource(tx, workspaceId);
    let live = (await readVersion(tx, workspaceId))?.source ?? {};
    if (version !== undefined) {
      const target = await readVersion(tx, workspaceId, version);
      if (!target) return "version";
      live = target.source;
    }
    const prefix = `templates/${key}/`;
    const paths = [...new Set([...Object.keys(drafts), ...Object.keys(live)])].filter(
      (path) => path.startsWith(prefix) && drafts[path] !== live[path],
    );
    const { reset } = await resetDrafts(tx, workspaceId, live, paths);
    return reset.toSorted();
  });
}
