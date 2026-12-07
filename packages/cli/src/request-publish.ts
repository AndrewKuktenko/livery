import type { PublishRequest, PublishRequestInput } from "@livery/contract";
import { request, type ApiConnection } from "./api.ts";
import { checkLines, type Output } from "./output.ts";

/**
 * Asks a Manager to publish the current drafts (`POST /v1/publish-requests`, ADR 0022).
 * The API publishes at once only when the Workspace lets agents publish and no critical
 * Template changes; otherwise a person approves or rejects it in the editor.
 */
export async function requestPublish(options: {
  note: string | undefined;
  api: ApiConnection;
}): Promise<Output> {
  const body: PublishRequestInput = options.note === undefined ? {} : { note: options.note };
  const asked = await request<PublishRequest>(options.api, "POST", "/v1/publish-requests", body);
  const lines =
    asked.status === "published"
      ? [`Published as Version ${asked.version}: this Workspace lets agents publish.`]
      : [
          `Asked for a publish (request ${asked.requestId}). A Manager approves or rejects it`,
          "in the Livery editor; `livery status` shows whether it's still waiting.",
          "Approving publishes the drafts as they are then, so leave them be until it's decided.",
        ];
  if (asked.checks.length > 0) lines.push("Checks:", ...checkLines(asked.checks));
  return { json: asked, text: lines.join("\n") };
}
