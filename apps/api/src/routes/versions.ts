import { CompileError } from "@livery/compile";
import { getVersion, listVersions, rollbackVersion } from "@livery/contract";
import { AgentPublishError } from "../agent-publishing.ts";
import { closeMootRequestsNow } from "../moot-requests.ts";
import { NoChangesError, NotInVersionError, rollbackSelected } from "../publish.ts";
import { errorBody, type App, type AppDeps } from "../context.ts";
import { agentRefusal } from "./publish.ts";
import { withWorkspace } from "../db/client.ts";
import {
  authorOf,
  listVersionRows,
  readVersion,
  rollbackWorkspace,
  toVersion,
} from "../versions.ts";

/** Version history and rollback. There are deliberately no routes that change or delete one. */
export function registerVersionRoutes(app: App, deps: AppDeps): void {
  const { db } = deps;

  // The body is optional: a rollback sent as JSON with nothing in it (as curl and older clients
  // do) is a rollback with no options, not malformed JSON.
  app.use("/v1/versions/:number/rollback", async (c, next) => {
    if (c.req.method === "POST" && (await c.req.raw.clone().text()).trim() === "") {
      const headers = new Headers(c.req.raw.headers);
      headers.delete("content-type");
      c.req.raw = new Request(c.req.raw.url, { method: "POST", headers });
    }
    return next();
  });

  app.openapi(listVersions, async (c) => {
    const workspaceId = c.get("workspaceId");
    const rows = await withWorkspace(db, workspaceId, (tx) => listVersionRows(tx, workspaceId));
    return c.json({ versions: rows.map(toVersion) }, 200);
  });

  app.openapi(getVersion, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { number } = c.req.valid("param");
    const row = await withWorkspace(db, workspaceId, (tx) => readVersion(tx, workspaceId, number));
    if (!row) return c.json(errorBody("not_found", `No Version ${number}`), 404);
    return c.json(toVersion(row), 200);
  });

  app.openapi(rollbackVersion, async (c) => {
    const { number } = c.req.valid("param");
    const author = authorOf(c.get("principal"));
    const input = (c.req.header("content-type") ?? "").includes("json")
      ? c.req.valid("json")
      : undefined;
    const resetDrafts = input?.resetDrafts === true;
    if (input?.only) {
      try {
        const version = await rollbackSelected(
          deps,
          c.get("workspaceId"),
          author,
          number,
          input.only,
          { resetDrafts },
        );
        if (version) {
          await closeMootRequestsNow(deps.db, c.get("workspaceId"), author.memberId);
          return c.json(version, 201);
        }
        return c.json(errorBody("not_found", `No Version ${number}`), 404);
      } catch (error) {
        if (error instanceof AgentPublishError) return c.json(agentRefusal(error), 403);
        if (error instanceof NotInVersionError) {
          return c.json(errorBody(error.code, error.message), 409);
        }
        if (error instanceof NoChangesError) {
          const message = `Version ${number}'s ${input.only.templates.join(", ") || "parts"} are what's live`;
          return c.json(errorBody("already_published", message), 409);
        }
        if (error instanceof CompileError) {
          const { code, message, checks } = error;
          return c.json({ error: { code, message, checks } }, 422);
        }
        throw error;
      }
    }
    let result;
    try {
      result = await rollbackWorkspace(deps, c.get("workspaceId"), author, number, {
        resetDrafts,
      });
    } catch (error) {
      if (error instanceof AgentPublishError) return c.json(agentRefusal(error), 403);
      throw error;
    }
    if (result.ok) {
      await closeMootRequestsNow(deps.db, c.get("workspaceId"), author.memberId);
      return c.json(result.version, 201);
    }
    if (result.reason === "already_published") {
      return c.json(errorBody("already_published", `Version ${number} is already published`), 409);
    }
    return c.json(errorBody("not_found", `No Version ${number}`), 404);
  });
}
