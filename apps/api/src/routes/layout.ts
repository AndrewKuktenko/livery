import { currentLayout, getLayout, setLayout } from "@livery/contract";
import { eq } from "drizzle-orm";
import { recordChange } from "../audit.ts";
import type { App, AppDeps } from "../context.ts";
import { withWorkspace } from "../db/client.ts";
import { layouts } from "../db/schema.ts";

/** The Workspace's one Layout (v1). Every Workspace gets the default one when it's created. */
export function registerLayoutRoutes(app: App, { db }: AppDeps): void {
  app.openapi(getLayout, async (c) => {
    const workspaceId = c.get("workspaceId");
    const [row] = await withWorkspace(db, workspaceId, (tx) =>
      tx.select({ mjml: layouts.mjml }).from(layouts).where(eq(layouts.workspaceId, workspaceId)),
    );
    if (!row) throw new Error(`Workspace ${workspaceId} has no Layout`);
    // A default Layout of an earlier Livery is shown as the one emails are built with now.
    return c.json({ mjml: currentLayout(row.mjml) }, 200);
  });

  app.openapi(setLayout, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { mjml } = c.req.valid("json");
    await withWorkspace(db, workspaceId, async (tx) => {
      const [previous] = await tx
        .select({ mjml: layouts.mjml })
        .from(layouts)
        .where(eq(layouts.workspaceId, workspaceId));
      // What `getLayout` showed, stored back as it was: nothing changed, so nothing waits.
      if (previous && previous.mjml !== mjml && currentLayout(previous.mjml) === mjml) return;
      recordChange(c, previous?.mjml, mjml);
      await tx
        .insert(layouts)
        .values({ workspaceId, mjml })
        .onConflictDoUpdate({ target: layouts.workspaceId, set: { mjml } });
    });
    return c.json({ mjml, state: "draft" as const }, 200);
  });
}
