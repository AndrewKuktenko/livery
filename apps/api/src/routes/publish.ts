import { CompileError } from "@livery/compile";
import { getDrafts, getDraftStatus, publish } from "@livery/contract";
import { AgentPublishError } from "../agent-publishing.ts";
import type { App, AppDeps } from "../context.ts";
import type { NotificationEvents } from "../notification-events.ts";
import { acceptEmptyBody } from "./empty-body.ts";
import {
  DraftsChangedError,
  NoChangesError,
  publishWorkspace,
  readDrafts,
  readDraftStatus,
} from "../publish.ts";
import { authorOf } from "../versions.ts";

export function registerPublishRoutes(app: App, deps: AppDeps, events: NotificationEvents): void {
  app.openapi(getDraftStatus, async (c) =>
    c.json(await readDraftStatus(deps.db, c.get("workspaceId")), 200),
  );

  app.openapi(getDrafts, async (c) => c.json(await readDrafts(deps.db, c.get("workspaceId")), 200));

  // A publish with an empty body publishes every draft, as before it took one.
  acceptEmptyBody(app, "/v1/publish");

  app.openapi(publish, async (c) => {
    try {
      const author = authorOf(c.get("principal"));
      const { only, expected } = (c.req.header("content-type") ?? "").includes("json")
        ? c.req.valid("json")
        : {};
      const scope = only ? { only, ...(expected !== undefined && { expected }) } : "all";
      const published = await publishWorkspace(deps, c.get("workspaceId"), author, scope);
      // Whoever asked for what's now live hears it is (moot-requests.ts).
      const principal = c.get("principal");
      if (principal.kind === "member") {
        await events.requestsLive(c.get("workspaceId"), published.version, principal);
      }
      return c.json(published, 201);
    } catch (error) {
      if (error instanceof AgentPublishError) return c.json(agentRefusal(error), 403);
      if (error instanceof NoChangesError || error instanceof DraftsChangedError) {
        return c.json({ error: { code: error.code, message: error.message } }, 409);
      }
      if (error instanceof CompileError) {
        const { code, message, checks } = error;
        return c.json({ error: { code, message, checks } }, 422);
      }
      throw error;
    }
  });
}

/** The 403 body for an agent's refused publish or rollback. */
export function agentRefusal({ code, message, templates }: AgentPublishError) {
  return { error: { code, message, ...(templates && { templates }) } };
}
