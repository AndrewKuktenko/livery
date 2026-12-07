import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";

/**
 * Notifications: Livery's own emails that tell a person something happened (docs/adr/0065).
 * Each person turns each kind on or off for themselves, in every Workspace at once; all are on
 * until they turn one off. At most one email of a kind goes to a person in 10 minutes: what
 * happens in between waits and goes out as one email, listing each.
 *
 * - `publish_requested`: someone asked the Workspace's Managers to publish a change.
 * - `change_live`: a Manager approved a change the person asked to publish.
 * - `request_declined`: a Manager declined a change the person asked to publish.
 * - `common_updated`: the Account updated a common Template the Workspace has its own version of.
 * - `plan_usage`: the Account used 80% of its plan's monthly allowance, for its Owners.
 */
export const NOTIFICATION_KINDS = [
  "publish_requested",
  "change_live",
  "request_declined",
  "common_updated",
  "plan_usage",
] as const;
export const NotificationKind = z.enum(NOTIFICATION_KINDS);
export type NotificationKind = z.infer<typeof NotificationKind>;

/** The longest a kind's emails wait: at most one of each kind per person in this many minutes. */
export const NOTIFICATION_BATCH_MINUTES = 10;

/** Whether each kind of notification is on for the signed-in person. */
export const NotificationSettings = z
  .object({
    publish_requested: z.boolean(),
    change_live: z.boolean(),
    request_declined: z.boolean(),
    common_updated: z.boolean(),
    plan_usage: z.boolean(),
  })
  .openapi("NotificationSettings");
export type NotificationSettings = z.infer<typeof NotificationSettings>;

const errors = {
  400: { description: "Invalid input.", content: { "application/json": { schema: ErrorBody } } },
  401: { description: "Not signed in.", content: { "application/json": { schema: ErrorBody } } },
  403: {
    description: "Only a signed-in person, never a key, has notifications.",
    content: { "application/json": { schema: ErrorBody } },
  },
};

export const getNotificationSettings = createRoute({
  method: "get",
  path: "/v1/notification-settings",
  summary: "Which notification emails you get, in every Workspace (signed in)",
  responses: {
    200: {
      description: "Each kind, on or off.",
      content: { "application/json": { schema: NotificationSettings } },
    },
    ...errors,
  },
});

export const updateNotificationSettings = createRoute({
  method: "patch",
  path: "/v1/notification-settings",
  summary: "Turn notification emails on or off; kinds left out stay as they are (signed in)",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: NotificationSettings.partial() } },
    },
  },
  responses: {
    200: {
      description: "Each kind, on or off, after the change.",
      content: { "application/json": { schema: NotificationSettings } },
    },
    ...errors,
  },
});
