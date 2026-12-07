import {
  decideAssistantConsent,
  getAssistantConsent,
  listConnectedAssistants,
  revokeConnectedAssistant,
} from "@livery/contract";
import type { Auth } from "../auth/better-auth.ts";
import { requireSignedIn, signedInUserId } from "../auth/middleware.ts";
import { errorBody, type App } from "../context.ts";
import { authErrorResponse } from "./workspaces.ts";

/**
 * The consent screen and "Connected assistants" (docs/adr/0033). Person routes: they act for
 * the signed-in person across their Workspaces, and take no API key or assistant token, so a
 * leaked credential can neither approve an assistant nor hide one.
 */
export function registerAssistantRoutes(app: App, auth: Auth): void {
  app.use("/v1/assistant-consent", requireSignedIn());
  app.use("/v1/connected-assistants", requireSignedIn());
  app.use("/v1/connected-assistants/*", requireSignedIn());

  app.openapi(getAssistantConsent, async (c) => {
    try {
      const request = await auth.assistantConsentRequest(c.req.valid("query").oauthQuery);
      return c.json({ ...request, workspaces: await auth.listWorkspaces(signedInUserId(c)) }, 200);
    } catch (error) {
      return authErrorResponse(c, error);
    }
  });

  app.openapi(decideAssistantConsent, async (c) => {
    const { oauthQuery, decision, workspaceId } = c.req.valid("json");
    let approval: { approve: true; workspaceId: string } | { approve: false } = { approve: false };
    if (decision === "approve") {
      if (!workspaceId) {
        return c.json(errorBody("invalid_request", "Choose a Workspace to connect it to"), 400);
      }
      const theirs = await auth.listWorkspaces(signedInUserId(c));
      if (!theirs.some((w) => w.workspaceId === workspaceId)) {
        return c.json(errorBody("forbidden", "You are not a member of this workspace"), 403);
      }
      approval = { approve: true, workspaceId };
    }
    try {
      const redirectUrl = await auth.decideAssistantConsent(c.req.raw, oauthQuery, approval);
      return c.json({ redirectUrl }, 200);
    } catch (error) {
      return authErrorResponse(c, error);
    }
  });

  app.openapi(listConnectedAssistants, async (c) => {
    const userId = signedInUserId(c);
    const [grants, theirs] = await Promise.all([
      auth.listAssistantGrants(userId),
      auth.listWorkspaces(userId),
    ]);
    const names = new Map(theirs.map((w) => [w.workspaceId, w.name]));
    const assistants = grants.map((grant) => ({
      grantId: grant.grantId,
      name: grant.assistantName,
      workspaceId: grant.workspaceId,
      workspaceName: names.get(grant.workspaceId) ?? "",
      connectedAt: grant.createdAt.toISOString(),
      lastUsedAt: grant.lastUsedAt?.toISOString() ?? null,
    }));
    return c.json({ assistants }, 200);
  });

  app.openapi(revokeConnectedAssistant, async (c) => {
    const revoked = await auth.revokeAssistantGrant(
      signedInUserId(c),
      c.req.valid("param").grantId,
    );
    if (!revoked) return c.json(errorBody("not_found", "No such connected assistant"), 404);
    return c.body(null, 204);
  });
}
