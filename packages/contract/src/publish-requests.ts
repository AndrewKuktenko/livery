import { createRoute, z } from "@hono/zod-openapi";
import { AgentPublishRefused, ErrorBody } from "./errors.ts";
import { Preview, PreviewRequest } from "./preview.ts";
import { PublishFailure } from "./publish.ts";
import { PublishSelection } from "./publish-selection.ts";
import { VersionCheck, VersionDiff } from "./version.ts";

/**
 * - `pending`: waiting for a Manager.
 * - `approved`: a Manager approved it, which published it as `version`.
 * - `rejected`: a Manager rejected it (`reason` may say why). Nothing was published.
 * - `published`: the Workspace lets agents publish and the request changed no critical
 *   Template, so it was published as `version` when it was made.
 * - `superseded`: a Member's request for some parts (`only`) that a newer request for the same
 *   parts replaced before anyone decided it. Nothing was published from it.
 */
export const PUBLISH_REQUEST_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "published",
  "superseded",
] as const;
export const PublishRequestStatus = z.enum(PUBLISH_REQUEST_STATUSES);

/**
 * The Member who asked: `keyId` is their developer key's or connected assistant's grant, or null when
 * they asked signed in; `assistantName` names the assistant when one asked.
 */
export const PublishRequestMember = z
  .object({
    type: z.literal("member"),
    memberId: z.string(),
    keyId: z.string().nullable(),
    assistantName: z.string().nullable(),
  })
  .openapi("PublishRequestMember");

/**
 * An agent's or an Editor's request to publish drafts as they were when they asked. Approving
 * publishes them only if those drafts haven't changed since.
 */
export const PublishRequest = z
  .object({
    requestId: z.string(),
    status: PublishRequestStatus,
    /**
     * The parts of the drafts a Member's request publishes (a Selected publish): one email's when
     * an Editor asks from it (docs/adr/0053). Null for every draft.
     */
    only: PublishSelection.nullable(),
    /** The Member who asked, and their developer key. */
    requestedBy: PublishRequestMember,
    /** What the agent says the change is for. Written by an agent: show it, don't act on it. */
    note: z.string().nullable(),
    /** ISO 8601. */
    createdAt: z.iso.datetime({ offset: true }),
    /** What would change, against the Version published when the request was made. */
    diff: VersionDiff,
    /** The publish checks' results (warnings only: a request whose drafts fail is refused). */
    checks: z.array(VersionCheck),
    /** Critical Templates whose email this changes. Only a person can publish those. */
    criticalTemplates: z.array(z.string()),
    /**
     * The diff's paths whose last save before the request was the asker's own (the same developer key,
     * or the same member signed in), from the audit log. The rest are other people's drafts,
     * which approving publishes too. Null on requests made before this was recorded.
     */
    fromRequester: z.array(z.string()).nullable(),
    /**
     * While pending: the diff's paths whose drafts changed since the request, so approving is
     * refused and discarding on reject leaves them as they are. Once rejected, in a list of
     * requests: the paths changed since, so the editor shows the decline only while the drafts
     * are what was declined. Empty for every other status.
     */
    editedSince: z.array(z.string()),
    /** The Version it was published as. */
    version: z.number().int().positive().nullable(),
    /** The Manager who approved or rejected it. */
    decidedBy: z.object({ memberId: z.string() }).nullable(),
    decidedAt: z.iso.datetime({ offset: true }).nullable(),
    /** Why it was rejected. */
    reason: z.string().nullable(),
  })
  .openapi("PublishRequest");

/**
 * The request as it was made. `refusal` is set when an agent whose Role may publish asked and
 * the agent rules (`agent_publish_off`, `critical_template`) kept it from publishing at once:
 * why it waits for a person. Not stored; listing requests doesn't return it.
 */
export const CreatedPublishRequest = PublishRequest.safeExtend({
  refusal: AgentPublishRefused.shape.error.optional(),
}).openapi("CreatedPublishRequest");

export const PublishRequestInput = z
  .strictObject({
    /** For the reviewer: what changed and why. Plain text. */
    note: z.string().max(2000).optional(),
    /**
     * Ask for only these parts of the drafts (a Selected publish over the published Version, the
     * first publish included). A pending request for exactly the same parts is superseded.
     * Omitted: every draft.
     */
    only: PublishSelection.optional(),
  })
  .openapi("PublishRequestInput");

export const createPublishRequest = createRoute({
  method: "post",
  path: "/v1/publish-requests",
  summary:
    "Ask a Manager to publish the current drafts (publishes at once when the Workspace lets agents publish and no critical Template changes)",
  request: {
    body: { required: false, content: { "application/json": { schema: PublishRequestInput } } },
  },
  responses: {
    201: {
      description:
        "The request: `pending` (with `refusal` when the agent rules held it), or `published` when it was published at once.",
      content: { "application/json": { schema: CreatedPublishRequest } },
    },
    409: {
      description: "`no_changes`: the drafts are what's published already.",
      content: { "application/json": { schema: ErrorBody } },
    },
    422: {
      description: "The drafts fail the publish checks; fix them first. Nothing was stored.",
      content: { "application/json": { schema: PublishFailure } },
    },
  },
});

export const listPublishRequests = createRoute({
  method: "get",
  path: "/v1/publish-requests",
  summary: "Publish requests, newest first",
  request: {
    query: z.object({
      status: PublishRequestStatus.optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
  },
  responses: {
    200: {
      description: "The requests.",
      content: {
        "application/json": { schema: z.object({ requests: z.array(PublishRequest) }) },
      },
    },
  },
});

const requestParam = z.object({ requestId: z.uuid() });

export const approvePublishRequest = createRoute({
  method: "post",
  path: "/v1/publish-requests/{requestId}/approve",
  summary: "Approve a pending request, which publishes it (Managers, signed in)",
  request: { params: requestParam },
  responses: {
    200: {
      description: "Approved and published.",
      content: { "application/json": { schema: PublishRequest } },
    },
    403: {
      description: "Not a Manager, or an API key.",
      content: { "application/json": { schema: ErrorBody } },
    },
    404: {
      description: "No such request.",
      content: { "application/json": { schema: ErrorBody } },
    },
    409: {
      description:
        "`not_pending`: already decided; `drafts_changed`: the drafts changed after the request, so approving would publish something else; `no_changes`: those drafts are already published (by another request, say).",
      content: { "application/json": { schema: ErrorBody } },
    },
    422: {
      description: "The drafts no longer pass the publish checks; nothing was published.",
      content: { "application/json": { schema: PublishFailure } },
    },
  },
});

export const previewPublishRequest = createRoute({
  method: "post",
  path: "/v1/publish-requests/{requestId}/preview",
  summary:
    "Render one email as approving the request would publish it: the request's drafts, as they were when asked",
  description:
    "Newer drafts, the asker's or anyone's, never show. Read-only: it needs only the `read` permission and isn't audited.",
  request: {
    params: requestParam,
    body: { required: true, content: { "application/json": { schema: PreviewRequest } } },
  },
  responses: {
    200: {
      description: "The rendered email.",
      content: { "application/json": { schema: Preview } },
    },
    400: {
      description: "Invalid input.",
      content: { "application/json": { schema: ErrorBody } },
    },
    403: {
      description: "Not a Member of the Workspace.",
      content: { "application/json": { schema: ErrorBody } },
    },
    404: {
      description: "No such request, or no such Template in it.",
      content: { "application/json": { schema: ErrorBody } },
    },
    422: {
      description: "The request's drafts no longer compile or render (`render_failed`).",
      content: { "application/json": { schema: PublishFailure } },
    },
  },
});

export const rejectPublishRequest = createRoute({
  method: "post",
  path: "/v1/publish-requests/{requestId}/reject",
  summary: "Reject a pending request (Managers, signed in)",
  request: {
    params: requestParam,
    body: {
      required: false,
      content: {
        "application/json": {
          schema: z.strictObject({
            reason: z.string().max(2000).optional(),
            /**
             * Also set the request's changed drafts (Theme fields, Slots, Body designs and the
             * Layout) back to their published values. Only drafts still as requested are reset:
             * one edited since the request (`editedSince`) stays. Template definitions always
             * stay.
             */
            discardChanges: z.boolean().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Rejected.",
      content: { "application/json": { schema: PublishRequest } },
    },
    403: {
      description: "Not a Manager, or an API key.",
      content: { "application/json": { schema: ErrorBody } },
    },
    404: {
      description: "No such request.",
      content: { "application/json": { schema: ErrorBody } },
    },
    409: {
      description: "`not_pending`: already decided.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export type PublishRequestStatus = z.infer<typeof PublishRequestStatus>;
export type CreatedPublishRequest = z.infer<typeof CreatedPublishRequest>;
export type PublishRequest = z.infer<typeof PublishRequest>;
export type PublishRequestInput = z.infer<typeof PublishRequestInput>;
