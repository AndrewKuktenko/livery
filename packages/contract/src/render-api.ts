import { createRoute, z } from "@hono/zod-openapi";
import { isTimeZone } from "./theme.ts";

/**
 * The Render server's API (`apps/render-server`): the SDK's `render()` over HTTP, for platforms
 * that don't run Node. Its own routes, not the Livery API's (`API_ROUTES`).
 */

/** What `POST /v1/render` takes: the SDK's `render()` input, plus its `strict` option. */
export const RenderRequest = z
  .object({
    /** The Template key, such as `booking.confirmed`. */
    template: z.string().min(1).max(200).openapi({ example: "booking.confirmed" }),
    /**
     * The Workspace whose email to render, by its ID or slug. Needed with an Account send key,
     * which works for every Workspace of its Account; a Workspace's own key needs none (given,
     * it must name that Workspace).
     */
    workspace: z.string().min(1).max(200).optional().openapi({ example: "harbor-lodge" }),
    /**
     * The recipient's locale, such as `fr-CA` (`fr_ca` works too). Defaults to en-US and falls
     * back along the locale chain. One that isn't a locale tag renders en-US, and the result's
     * `unknownLocale` names it (strict mode refuses it instead).
     */
    locale: z.string().max(100).optional().openapi({ example: "fr-CA" }),
    /** The payload, matching the Template's schema. Top-level keys are Liquid variables. */
    data: z
      .record(z.string(), z.unknown())
      .openapi({ example: { firstName: "Ada", reference: "B-1042" } }),
    /**
     * Render the way publish checks do: a variable `data` lacks, or a locale that isn't a locale
     * tag, is an error instead of rendering anyway. For CI and staging.
     */
    strict: z.boolean().optional(),
    /** An IANA time zone for the dates the email formats, in place of the Theme's time zone. */
    timeZone: z
      .string()
      .refine(isTimeZone, "Use an IANA time zone such as UTC or Europe/Paris")
      .optional()
      .openapi({ example: "America/New_York" }),
  })
  .openapi("RenderRequest");

/** An address with an optional display name, as `from` and `replyTo` both carry one. */
const Address = z.object({ name: z.string().optional(), address: z.string() });

/** What `POST /v1/render` returns: the SDK's `RenderedEmail`, as JSON. */
export const RenderResult = z
  .object({
    subject: z.string(),
    html: z.string(),
    /** Plain-text alternative, rendered with the same data. */
    text: z.string(),
    /** The sender, from the resolved Theme. Absent when the Theme sets no sender address. */
    from: Address.optional(),
    /**
     * The reply-to, from the resolved Theme, the same shape as `from`. The Theme has no reply-to
     * name, so only `address` is set. Absent when the Theme sets none.
     */
    replyTo: Address.optional(),
    /** The published Version that rendered this email. */
    version: z.number().int().positive(),
    /** The locale that rendered: the first in the requested locale's chain with an email. */
    locale: z.string().openapi({ example: "fr" }),
    /** The `locale` asked for, present only when it isn't a locale tag, so en-US rendered. */
    unknownLocale: z.string().optional(),
  })
  .openapi("RenderResult");

/**
 * Every code a Render server error carries, each with one HTTP status:
 *
 * - `unauthorized` (401): no send key, a key that isn't one, or one Livery refused (an Account
 *   key naming a Workspace its Account doesn't have included).
 * - `invalid_data` (400 for a body that doesn't match `RenderRequest`, 422 in strict mode for a
 *   variable `data` lacks or a locale that isn't a locale tag).
 * - `workspace_required` (400): an Account send key, and no `workspace`.
 * - `workspace_mismatch` (403): a Workspace's send key, and a `workspace` that names another.
 * - `template_not_found` (404): the published Version has no such Template.
 * - `payload_too_large` (413): the body is over the server's limit.
 * - `render_failed` (422): the email failed to render with this data.
 * - `rate_limited` (429): this key's Workspace (an Account key's Account) sent too many requests, or the server is
 *   starting too many SDKs for new keys or Workspaces at once; `Retry-After` says when to retry.
 * - `no_bundle` (503): no published bundle could be loaded yet.
 * - `not_found` (404): no such route. `internal` (500): a bug.
 */
export const RENDER_ERROR_CODES = [
  "unauthorized",
  "invalid_data",
  "workspace_required",
  "workspace_mismatch",
  "template_not_found",
  "payload_too_large",
  "render_failed",
  "rate_limited",
  "no_bundle",
  "not_found",
  "internal",
] as const;

export const RenderErrorCode = z.enum(RENDER_ERROR_CODES);
export type RenderErrorCode = z.infer<typeof RenderErrorCode>;

export const RenderErrorBody = z
  .object({
    error: z.object({
      code: RenderErrorCode,
      message: z.string(),
    }),
  })
  .openapi("RenderError");

const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: RenderErrorBody } },
});

export const postRender = createRoute({
  method: "post",
  path: "/v1/render",
  summary: "Render a Workspace's published Template in a locale, with the recipient's data",
  security: [{ sdkKey: [] }],
  request: {
    body: { required: true, content: { "application/json": { schema: RenderRequest } } },
  },
  responses: {
    200: {
      description: "The rendered email, exactly as the Node SDK's `render()` returns it.",
      content: { "application/json": { schema: RenderResult } },
    },
    400: errorResponse(
      "`invalid_data`: the body doesn't match `RenderRequest`. `workspace_required`: an Account send key, and no `workspace`.",
    ),
    401: errorResponse(
      "`unauthorized`: no send key, a key that isn't one, or one Livery refused (an Account key naming a Workspace its Account doesn't have included).",
    ),
    403: errorResponse(
      "`workspace_mismatch`: a Workspace's send key, and a `workspace` that names another.",
    ),
    404: errorResponse("`template_not_found`: the published Version has no such Template."),
    413: errorResponse("`payload_too_large`: the body is over the server's limit."),
    422: errorResponse(
      "`invalid_data` (strict mode: a variable `data` lacks, or a locale that isn't a locale tag) or `render_failed` (the email failed to render).",
    ),
    429: {
      ...errorResponse(
        "`rate_limited`: too many requests for this Workspace, or for new keys or Workspaces at once.",
      ),
      headers: z.object({
        "Retry-After": z.string().openapi({ description: "Seconds to wait before retrying." }),
      }),
    },
    503: errorResponse("`no_bundle`: no published bundle could be loaded yet."),
  },
});

export const getRenderHealth = createRoute({
  method: "get",
  path: "/healthz",
  summary: "Liveness: the server is up",
  security: [],
  responses: {
    200: {
      description: "Up.",
      content: { "application/json": { schema: z.object({ ok: z.literal(true) }) } },
    },
  },
});

export const RenderReadiness = z
  .object({
    ready: z.boolean(),
    /** Self-hosted: the published Version loaded, or null before the first bundle arrives. */
    version: z.number().int().positive().nullable().optional(),
  })
  .openapi("RenderReadiness");

export const getRenderReadiness = createRoute({
  method: "get",
  path: "/readyz",
  summary:
    "Readiness: self-hosted, ready once a bundle is loaded and while Livery accepts the SDK key; hosted, always ready",
  security: [],
  responses: {
    200: {
      description: "Ready to render.",
      content: { "application/json": { schema: RenderReadiness } },
    },
    503: {
      description: "Not ready: no bundle is loaded yet, or Livery refused the SDK key.",
      content: { "application/json": { schema: RenderReadiness } },
    },
  },
});

/** Every route the Render server serves; its OpenAPI document lists exactly these. */
export const RENDER_SERVER_ROUTES = [postRender, getRenderHealth, getRenderReadiness] as const;

export type RenderRequest = z.infer<typeof RenderRequest>;
export type RenderResult = z.infer<typeof RenderResult>;
export type RenderErrorBody = z.infer<typeof RenderErrorBody>;
export type RenderReadiness = z.infer<typeof RenderReadiness>;
