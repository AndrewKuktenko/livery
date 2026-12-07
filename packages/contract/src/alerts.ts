import { createRoute, z } from "@hono/zod-openapi";
import {
  ALERT_BATCH_MAX_EVENTS,
  ALERT_ERROR_CLASS,
  ALERT_ID_MAX_LENGTH,
  type AlertEvent as PlainAlertEvent,
} from "./alert-types.ts";
import { ErrorBody } from "./errors.ts";

/**
 * What an SDK reports when a render failed. Deliberately just these fields: no
 * payload, no recipient, no error message (a Liquid error message can quote data). Unknown
 * fields are refused, so nothing else can slip in.
 */
export const AlertEvent = z
  .strictObject({
    /** The Template key the app asked for, as given (it may not exist). */
    template: z.string().max(ALERT_ID_MAX_LENGTH),
    /** The Version that was loaded, or null when there was no usable bundle. */
    version: z.number().int().positive().nullable(),
    /** The error's class name, such as `RenderLimitError` or `MissingEntryError`. */
    errorClass: z.string().max(64).regex(ALERT_ERROR_CLASS),
    /** How many times this happened since the SDK's last post. */
    count: z.number().int().positive().max(1_000_000_000),
  })
  .openapi("AlertEvent");

export const AlertBatch = z
  .strictObject({ events: z.array(AlertEvent).min(1).max(ALERT_BATCH_MAX_EVENTS) })
  .openapi("AlertBatch");

/** Alert events summed by Template, Version and error class. */
export const AlertSummary = AlertEvent.extend({
  /** When the latest batch with this combination arrived. */
  lastSeenAt: z.iso.datetime(),
}).openapi("AlertSummary");

export const postAlerts = createRoute({
  method: "post",
  path: "/v1/alerts",
  summary: "Report SDK render-failure events",
  request: {
    /** The Workspace an Account send key reports for (its ID or slug), as on `GET /v1/bundle`. */
    query: z.object({ workspace: z.string().optional() }),
    body: { required: true, content: { "application/json": { schema: AlertBatch } } },
  },
  responses: {
    202: { description: "Stored." },
    400: {
      description: "Malformed, or carrying fields other than the alert fields.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export const listAlerts = createRoute({
  method: "get",
  path: "/v1/alerts",
  summary: "The Workspace's SDK alerts, most recent first",
  request: {
    query: z.object({
      /** Only this Template's alerts. */
      template: z.string().max(128).optional(),
    }),
  },
  responses: {
    200: {
      description: "Alert events summed per Template, Version and error class.",
      content: { "application/json": { schema: z.object({ alerts: z.array(AlertSummary) }) } },
    },
  },
});

// The type is the plain one in alert-types.ts (the published SDK can't depend on Zod). This
// fails to compile if the schema above stops describing exactly that type.
export type AlertEvent = PlainAlertEvent;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
export type SchemaMatchesAlertType = Assert<Same<z.infer<typeof AlertEvent>, AlertEvent>>;
export type AlertBatch = z.infer<typeof AlertBatch>;
export type AlertSummary = z.infer<typeof AlertSummary>;
