import { createRoute, z } from "@hono/zod-openapi";
import { AgentPublishRefused, ErrorBody } from "./errors.ts";
import { PublishSelection } from "./publish-selection.ts";
import { PublishFailure, VersionCheck, VersionDiff } from "./version.ts";

// Defined beside VersionCheck, so a rollback's 422 can name it too; imported from here as before.
export { PublishFailure };

export const PublishResult = z
  .object({
    /** The new Version's number. */
    version: z.number().int().positive(),
    /** Every check result. A publish that succeeds can still carry warnings. */
    checks: z.array(VersionCheck),
  })
  .openapi("PublishResult");

export const PublishInput = z
  .strictObject({
    /**
     * Publish only these parts of the drafts, over the published Version (before the first, the
     * starting point). Omitted: every draft. While the Brand has never been published, a publish
     * that names an email takes the Theme's drafts along (docs/adr/0074).
     */
    only: PublishSelection.optional(),
    /**
     * With `only`: the `draftsDigest` of the chosen parts' drafts as the review showed them. When
     * the drafts differ by the time it publishes (someone saved meanwhile), it's refused with 409
     * `drafts_changed` and nothing is published (docs/adr/0074).
     */
    expected: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
  })
  .openapi("PublishInput");

export const publish = createRoute({
  method: "post",
  path: "/v1/publish",
  summary: "Check and compile the Workspace's drafts into a new bundle and Version",
  request: {
    body: { required: false, content: { "application/json": { schema: PublishInput } } },
  },
  responses: {
    201: {
      description: "Published.",
      content: { "application/json": { schema: PublishResult } },
    },
    403: {
      description:
        "Not a Manager, or a developer key the Workspace doesn't let publish this change.",
      content: { "application/json": { schema: AgentPublishRefused } },
    },
    409: {
      description:
        "`no_changes`: the drafts (or the selected parts of them) are what the newest Version (or, before one, the starting point) publishes already. `drafts_changed`: the selected parts' drafts aren't the ones `expected` names any more. Nothing was published.",
      content: { "application/json": { schema: ErrorBody } },
    },
    422: {
      description: "The drafts don't compile or a check found errors; nothing was published.",
      content: { "application/json": { schema: PublishFailure } },
    },
  },
});

/**
 * Whether publishing now would change anything. `publishedVersion` is the newest Version's number
 * (null before the first publish). `unpublishedChanges` is true when the drafts differ from that
 * Version's, or, before the first publish, once the Workspace has a Template to publish.
 */
export const DraftStatus = z
  .object({
    publishedVersion: z.number().int().positive().nullable(),
    unpublishedChanges: z.boolean(),
  })
  .openapi("DraftStatus");

export const getDraftStatus = createRoute({
  method: "get",
  path: "/v1/drafts/status",
  summary: "Whether the drafts hold changes the published Version doesn't",
  responses: {
    200: {
      description: "The newest Version's number and whether the drafts differ from it.",
      content: { "application/json": { schema: DraftStatus } },
    },
  },
});

/**
 * Who saved a draft path last, from the audit log: the member, and the developer key they used (null:
 * signed in). Paths no recorded write explains (a rollback's or a reset's) have no writer.
 */
export const DraftWriter = z
  .object({
    memberId: z.string().nullable(),
    keyId: z.string().nullable(),
    /** ISO 8601. */
    at: z.string(),
  })
  .openapi("DraftWriter");

/**
 * The drafts as the next publish would ship them: every value by draft path (the same paths as
 * a Version's diff), what changed since the published Version (all added before the first
 * publish), and who saved each changed path last.
 */
export const Drafts = z
  .object({
    publishedVersion: z.number().int().positive().nullable(),
    values: z.record(z.string(), z.string()),
    changes: VersionDiff,
    writers: z.record(z.string(), DraftWriter),
    /**
     * False while recipients get the Brand the Workspace started with: no publish has changed it
     * yet, so the next email published takes the Brand's changes along (docs/adr/0074).
     */
    themePublished: z.boolean(),
  })
  .openapi("Drafts");

export const getDrafts = createRoute({
  method: "get",
  path: "/v1/drafts",
  summary: "The drafts, what publishing them would change, and who saved each change last",
  responses: {
    200: {
      description: "The drafts and their changes since the published Version.",
      content: { "application/json": { schema: Drafts } },
    },
  },
});

export type PublishResult = z.infer<typeof PublishResult>;
export type DraftWriter = z.infer<typeof DraftWriter>;
export type Drafts = z.infer<typeof Drafts>;
export type DraftStatus = z.infer<typeof DraftStatus>;
