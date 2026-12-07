import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";
import { PublishFailure } from "./publish.ts";
import { PublishSelection } from "./publish-selection.ts";
import { Locale } from "./slot.ts";
import { TemplateKey } from "./template.ts";
import { isTimeZone } from "./theme.ts";
import { VersionCheck } from "./version.ts";

/**
 * What to preview: one Template, in one locale. Nothing is stored.
 */
export const PreviewRequest = z
  .object({
    template: TemplateKey,
    /** The recipient's locale. Defaults to en-US and falls back along the locale chain. */
    locale: Locale.optional(),
    /** The payload. Defaults to the Template's sample payload. */
    data: z.record(z.string(), z.unknown()).optional(),
    /**
     * The IANA time zone dates show in, as the SDK's `timeZone` render option sets it. Defaults
     * to the Theme's `timeZone`.
     */
    timeZone: z
      .string()
      .refine(isTimeZone, "Use an IANA time zone such as UTC or Europe/Paris")
      .optional()
      .openapi({ example: "Europe/Paris" }),
  })
  .openapi("PreviewRequest");

/** Screenshot viewports: `desktop` is 800 px wide, `mobile` 375 px. */
export const SCREENSHOT_SIZES = ["desktop", "mobile"] as const;
export const ScreenshotSize = z.enum(SCREENSHOT_SIZES);

/**
 * A preview request, optionally with a screenshot. Separate from `PreviewRequest`, which test
 * sends share.
 */
export const PreviewOptions = PreviewRequest.extend({
  /**
   * Also render the HTML in Chromium on the API and return a PNG of the whole email, at this
   * viewport. The preview comes back even when the screenshot fails (`screenshotError`).
   */
  screenshot: ScreenshotSize.optional(),
  /**
   * Render what's live, the published Version, instead of the drafts: for "Compare with live".
   * 404 `not_found` before the first publish.
   */
  live: z.boolean().optional(),
  /**
   * Render this Version as it was published instead of the drafts: for Compare in an email's
   * history. 404 `not_found` when the Workspace has no such Version.
   */
  version: z.number().int().positive().optional(),
  /**
   * Render a draft still being written as a test send would send it (docs/adr/0092): problems
   * that only hold a publish back don't fail the preview, and come back as error-level `checks`.
   * A draft no email can be made from still fails with 422.
   */
  unfinished: z.boolean().optional(),
}).openapi("PreviewOptions");

/** A PNG of the whole rendered email, base64-encoded. */
export const Screenshot = z
  .object({
    mimeType: z.literal("image/png"),
    /** The viewport width in CSS pixels. */
    width: z.number().int().positive(),
    data: z.string(),
  })
  .openapi("Screenshot");

/**
 * What an inbox warns about: the subject or the preview text is longer than phones show (both are
 * cut), or the email sets no preview text (inboxes then show its first words).
 */
export const INBOX_WARNINGS = ["subject_cut", "preview_text_cut", "preview_text_empty"] as const;

export const InboxWarning = z
  .object({
    warning: z.enum(INBOX_WARNINGS),
    /** The warning in plain words, for the person writing the email. */
    message: z.string(),
  })
  .openapi("InboxWarning");

/**
 * The email as a row in a phone's inbox list: its subject, then the preview line (the preview
 * text, then the email's first words, as inboxes run them on), each cut with "…" where phones cut
 * it. Its warnings are never publish checks: an email that phones cut still sends.
 */
export const InboxPreview = z
  .object({
    /** The preview text the email sets (MJML's `<mj-preview>`), "" when it sets none. */
    previewText: z.string(),
    phoneSubject: z.string(),
    phonePreviewLine: z.string(),
    warnings: z.array(InboxWarning),
  })
  .openapi("InboxPreview");

/**
 * The email the current drafts would send, rendered through the same compile and render code a
 * publish and the SDK use.
 */
export const Preview = z
  .object({
    subject: z.string(),
    html: z.string(),
    text: z.string(),
    /** The email as a phone's inbox lists it, with what phones cut. */
    inbox: InboxPreview,
    /** The locale actually rendered: the first in the requested locale's chain with an email. */
    locale: Locale,
    /**
     * The publish checks' results for this Template (warnings only: errors fail with 422), and
     * a `data` warning for each way `data` doesn't match the Template's schema.
     */
    checks: z.array(VersionCheck),
    /** When asked for: the email as Chromium renders it. */
    screenshot: Screenshot.optional(),
    /**
     * When a screenshot was asked for but couldn't be taken: `screenshot_unavailable` (this
     * API has no browser) or `screenshot_failed`.
     */
    screenshotError: z.object({ code: z.string(), message: z.string() }).optional(),
  })
  .openapi("Preview");

export const preview = createRoute({
  method: "post",
  path: "/v1/preview",
  summary: "Render the current drafts of one Template, without publishing",
  request: {
    body: { required: true, content: { "application/json": { schema: PreviewOptions } } },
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
    404: {
      description: "No such Template in this Workspace.",
      content: { "application/json": { schema: ErrorBody } },
    },
    422: {
      description:
        "The drafts don't compile or a publish check found errors (`checks`), or the email failed to render with `data` (`render_failed`).",
      content: { "application/json": { schema: PublishFailure } },
    },
  },
});

/**
 * The publish checks run on the current drafts. `passed` is false when a publish would be
 * refused; `error` then says why, as a publish would (`checks_failed`, `liquid_not_allowed`, ...).
 */
export const CheckRun = z
  .object({
    passed: z.boolean(),
    checks: z.array(VersionCheck),
    error: z.object({ code: z.string(), message: z.string() }).optional(),
  })
  .openapi("CheckRun");

export const CheckRunInput = z
  .strictObject({
    /**
     * Check what a publish of these parts would put live: the published Version with those parts
     * taken from the drafts (and the first Brand along, docs/adr/0074), as `POST /v1/publish`
     * with the same `only` compiles it. Other drafts aren't checked, as they wouldn't go live.
     * Omitted: every draft.
     */
    only: PublishSelection.optional(),
  })
  .openapi("CheckRunInput");

export const runChecks = createRoute({
  method: "post",
  path: "/v1/checks",
  summary: "Run the publish checks on the current drafts, without publishing",
  request: {
    body: { required: false, content: { "application/json": { schema: CheckRunInput } } },
  },
  responses: {
    200: {
      description: "The check results, passing or not.",
      content: { "application/json": { schema: CheckRun } },
    },
  },
});

export type PreviewRequest = z.infer<typeof PreviewRequest>;
export type PreviewOptions = z.infer<typeof PreviewOptions>;
export type ScreenshotSize = z.infer<typeof ScreenshotSize>;
export type Screenshot = z.infer<typeof Screenshot>;
export type Preview = z.infer<typeof Preview>;
export type InboxPreview = z.infer<typeof InboxPreview>;
export type InboxWarning = z.infer<typeof InboxWarning>;
export type CheckRun = z.infer<typeof CheckRun>;
