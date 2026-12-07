import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";

/**
 * Who made the writes to list: `agent` (through a developer key) or `person` (a Member, signed
 * in). Absent: everyone.
 */
export const AUDIT_ACTORS = ["agent", "person"] as const;

/**
 * One successful write. `memberId` is set for writes by a member (signed in, or through their
 * developer key); `keyId` is set for writes made with any API key, such as an agent's.
 *
 * The path names what was written (`/v1/theme/footer`,
 * `/v1/templates/booking.confirmed/slots/body/fr`). A draft write (a Theme field, Slot or the
 * Layout) records its value before and after in `change`; other writes record their JSON `body`, without payloads (a test
 * send's `data`, a Template's `sample`) or secrets. Responses are never recorded, so a new API
 * key's secret never is.
 */
export const AuditEvent = z
  .object({
    eventId: z.string(),
    at: z.string(),
    memberId: z.string().nullable(),
    keyId: z.string().nullable(),
    /**
     * The connected assistant that made the write, by the name it registered with (`keyId` is
     * then its grant's ID). Null for API keys and signed-in people.
     */
    assistantName: z.string().nullable(),
    method: z.string(),
    path: z.string(),
    status: z.number().int(),
    /** The request's JSON body, payloads and secrets left out. Null without one, or with `change`. */
    body: z.record(z.string(), z.unknown()).nullable(),
    /** A draft write: the value before and after (null: none). */
    change: z.object({ before: z.string().nullable(), after: z.string().nullable() }).nullable(),
    /**
     * What the write did, in a Manager's words ("Changed Welcome's subject", "Made a send key"):
     * emails by their names, and no paths, element IDs or keys' names for developers' tools
     * (docs/adr/0072).
     */
    summary: z.string(),
  })
  .openapi("AuditEvent");

export const listAuditEvents = createRoute({
  method: "get",
  path: "/v1/audit",
  summary: "The Workspace's audit log, newest first (Managers)",
  request: {
    query: z.object({
      limit: z.coerce.number().int().min(1).max(500).default(100),
      /** Only agents' writes (developer keys and connected assistants), or people's (signed in). */
      by: z.enum(AUDIT_ACTORS).optional(),
    }),
  },
  responses: {
    200: {
      description: "Audit events.",
      content: { "application/json": { schema: z.object({ events: z.array(AuditEvent) }) } },
    },
    401: { description: "Not signed in.", content: { "application/json": { schema: ErrorBody } } },
    403: {
      description: "Not allowed for this role.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

/**
 * One successful write to an Account itself (its keys, people's roles, sending, common
 * Templates and brand) or a Workspace made in it: the person who made it, signed in
 * or with an Account key (`keyId`), and its body without secrets.
 */
export const AccountAuditEvent = z
  .object({
    eventId: z.string(),
    at: z.string(),
    userId: z.string().nullable(),
    /** Their sign-in email, when they still have one. */
    email: z.string().nullable(),
    keyId: z.string().nullable(),
    method: z.string(),
    path: z.string(),
    status: z.number().int(),
    body: z.record(z.string(), z.unknown()).nullable(),
    /** What the write did, in a Manager's words (docs/adr/0072). */
    summary: z.string(),
  })
  .openapi("AccountAuditEvent");

export const listAccountAuditEvents = createRoute({
  method: "get",
  path: "/v1/accounts/{accountId}/audit",
  summary: "The Account's audit log, newest first (its Owners and Admins)",
  request: {
    params: z.object({ accountId: z.string() }),
    query: z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) }),
  },
  responses: {
    200: {
      description: "Audit events.",
      content: {
        "application/json": { schema: z.object({ events: z.array(AccountAuditEvent) }) },
      },
    },
    401: { description: "Not signed in.", content: { "application/json": { schema: ErrorBody } } },
    403: {
      description: "Not allowed for this credential.",
      content: { "application/json": { schema: ErrorBody } },
    },
    404: {
      description: "No such Account (for anyone but its Owners and Admins).",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export type AccountAuditEvent = z.infer<typeof AccountAuditEvent>;
export type AuditActor = (typeof AUDIT_ACTORS)[number];
export type AuditEvent = z.infer<typeof AuditEvent>;
export type AuditChange = NonNullable<AuditEvent["change"]>;
