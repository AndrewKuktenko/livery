import { getWorkspaceSettings, updateWorkspaceSettings } from "@livery/contract";
import { readSettings, writeSettings } from "../agent-publishing.ts";
import { requirePermission, requireSignedIn } from "../auth/middleware.ts";
import { gate, type App, type AppDeps } from "../context.ts";
import { withWorkspace } from "../db/client.ts";

/**
 * Workspace settings. Any member reads them; changing them takes a signed-in Manager, so
 * an agent can't let itself publish.
 */
export function registerSettingsRoutes(app: App, { db }: AppDeps): void {
  gate(app, updateWorkspaceSettings, requireSignedIn(), requirePermission("manageSettings"));

  app.openapi(getWorkspaceSettings, async (c) => {
    const workspaceId = c.get("workspaceId");
    const settings = await withWorkspace(db, workspaceId, (tx) => readSettings(tx, workspaceId));
    return c.json(settings, 200);
  });

  app.openapi(updateWorkspaceSettings, async (c) => {
    const workspaceId = c.get("workspaceId");
    const change = c.req.valid("json");
    const settings = await withWorkspace(db, workspaceId, (tx) =>
      writeSettings(tx, workspaceId, change),
    );
    return c.json(settings, 200);
  });
}
