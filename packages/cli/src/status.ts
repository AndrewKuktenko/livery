import type { CurrentMember, DraftStatus, PublishRequest, Template } from "@livery/contract";
import { request, type ApiConnection } from "./api.ts";
import { count, type Output } from "./output.ts";

/**
 * Where the Workspace stands, for the key in use: which Workspace and role, its Templates, the
 * published Version, whether the drafts hold changes nobody has published, and the publish
 * requests waiting for a person.
 */
export async function status(api: ApiConnection): Promise<Output> {
  const [me, { templates }, drafts, { requests }] = await Promise.all([
    request<CurrentMember>(api, "GET", "/v1/me"),
    request<{ templates: Template[] }>(api, "GET", "/v1/templates"),
    request<DraftStatus>(api, "GET", "/v1/drafts/status"),
    request<{ requests: PublishRequest[] }>(api, "GET", "/v1/publish-requests?status=pending"),
  ]);
  const pending = requests.map(({ requestId, note, createdAt }) => ({
    requestId,
    note,
    createdAt,
  }));
  const json = {
    workspaceId: me.workspaceId,
    workspaceName: me.workspaceName,
    role: me.role,
    apiUrl: api.baseUrl,
    templates: templates.map(({ key }) => key),
    publishedVersion: drafts.publishedVersion,
    unpublishedChanges: drafts.unpublishedChanges,
    pendingPublishRequests: pending,
  };

  const lines = [
    `Workspace: ${me.workspaceName} (${me.workspaceId}) at ${api.baseUrl}, as ${me.role}`,
    templates.length > 0
      ? `Templates: ${json.templates.join(", ")}`
      : "Templates: none yet. Define them in livery.templates.ts and run `livery push`.",
    drafts.publishedVersion === null
      ? "Published: nothing yet"
      : `Published: Version ${drafts.publishedVersion}`,
    drafts.unpublishedChanges
      ? "Drafts: changes nobody has published yet"
      : "Drafts: the same as what's published",
  ];
  if (pending.length > 0) {
    lines.push(`${count(pending.length, "publish request")} waiting for a Manager:`);
    for (const { requestId, note, createdAt } of pending) {
      lines.push(`  ${requestId} (${createdAt})${note ? `: ${note}` : ""}`);
    }
  } else if (drafts.unpublishedChanges) {
    lines.push("", "Next: run `livery request-publish` so a person can publish the drafts.");
  }
  return { json, text: lines.join("\n") };
}
