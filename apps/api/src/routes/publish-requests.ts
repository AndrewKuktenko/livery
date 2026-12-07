import { CompileError } from "@livery/compile";
import {
  approvePublishRequest,
  createPublishRequest,
  listPublishRequests,
  previewPublishRequest,
  rejectPublishRequest,
} from "@livery/contract";
import type { Context } from "hono";
import { requirePermission, requireSignedIn } from "../auth/middleware.ts";
import { errorBody, type App, type AppDeps, type AppEnv, type Principal } from "../context.ts";
import { previewDraft, PreviewError } from "../preview.ts";
import type { NotificationEvents } from "../notification-events.ts";
import * as requests from "../publish-requests.ts";
import { previewRefused } from "./refusals.ts";

function member(c: Context<AppEnv>): Extract<Principal, { kind: "member" }> {
  const principal = c.get("principal");
  if (principal.kind !== "member") throw new Error("Only members reach publish requests");
  return principal;
}

/**
 * Agents' publish requests. Any member (Editors and their keys too) may ask; deciding takes a
 * signed-in Manager, so an agent holding an Manager's key can't approve its own request.
 */
export function registerPublishRequestRoutes(
  app: App,
  deps: AppDeps,
  events: NotificationEvents,
): void {
  for (const decision of ["approve", "reject"]) {
    app.use(
      `/v1/publish-requests/:requestId/${decision}`,
      requireSignedIn(),
      requirePermission("publish"),
    );
  }

  app.openapi(createPublishRequest, async (c) => {
    const body = (c.req.header("content-type") ?? "").includes("json")
      ? c.req.valid("json")
      : undefined;
    try {
      const asker = member(c);
      const created = await requests.requestPublish(deps, asker, body?.note, body?.only);
      // Waiting for a Manager: they hear of it (docs/adr/0065).
      if (created.status === "pending") {
        await events.publishRequested(
          asker.workspaceId,
          { userId: asker.userId, assistant: asker.assistant?.name },
          { only: created.only },
        );
      }
      return c.json(created, 201);
    } catch (error) {
      if (error instanceof CompileError) {
        const { code, message, checks } = error;
        return c.json({ error: { code, message, checks } }, 422);
      }
      if (error instanceof requests.PublishRequestError) {
        return c.json(errorBody(error.code, error.message), 409);
      }
      throw error;
    }
  });

  app.openapi(listPublishRequests, async (c) => {
    const found = await requests.listPublishRequests(
      deps.db,
      c.get("workspaceId"),
      c.req.valid("query"),
    );
    return c.json({ requests: found }, 200);
  });

  app.openapi(approvePublishRequest, async (c) => {
    const { requestId } = c.req.valid("param");
    try {
      const approver = member(c);
      const approved = await requests.approvePublishRequest(deps, approver, requestId);
      // Its Member hears it's live, and so does anyone whose request it made moot.
      if (approved.version !== null) {
        await events.requestsLive(approver.workspaceId, approved.version, approver);
      }
      return c.json(approved, 200);
    } catch (error) {
      if (error instanceof CompileError) {
        const { code, message, checks } = error;
        return c.json({ error: { code, message, checks } }, 422);
      }
      if (error instanceof requests.PublishRequestError) {
        const body = errorBody(error.code, error.message);
        return error.status === 404 ? c.json(body, 404) : c.json(body, 409);
      }
      throw error;
    }
  });

  app.openapi(previewPublishRequest, async (c) => {
    const { requestId } = c.req.valid("param");
    const workspaceId = c.get("workspaceId");
    const requested = await requests.requestedSource(deps.db, workspaceId, requestId);
    if (!requested) return c.json(errorBody("not_found", "No such publish request"), 404);
    const asked = c.req.valid("json");
    try {
      const rendered = await previewDraft(deps, workspaceId, asked, requested.source);
      return c.json(rendered, 200);
    } catch (error) {
      if (!(error instanceof PreviewError)) throw error;
      return previewRefused(c, error);
    }
  });

  app.openapi(rejectPublishRequest, async (c) => {
    const { requestId } = c.req.valid("param");
    const input = (c.req.header("content-type") ?? "").includes("json")
      ? c.req.valid("json")
      : undefined;
    try {
      const decliner = member(c);
      const declined = await requests.rejectPublishRequest(
        deps.db,
        decliner,
        requestId,
        input ?? {},
      );
      // Whoever asked hears it was declined, and why (docs/adr/0083).
      await events.requestDeclined(decliner.workspaceId, declined.requestedBy.memberId, decliner, {
        only: declined.only,
        note: declined.reason,
        discarded: input?.discardChanges === true,
      });
      return c.json(declined, 200);
    } catch (error) {
      if (error instanceof requests.PublishRequestError) {
        const body = errorBody(error.code, error.message);
        return error.status === 404 ? c.json(body, 404) : c.json(body, 409);
      }
      throw error;
    }
  });
}
