import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";
import { RateLimited } from "./test-sends.ts";

/**
 * Confirming your sign-in email (docs/adr/0086): a password sign-up proves nothing about the
 * address, so Livery emails a "Confirm your email" link at sign-up, and again when asked here.
 * Opening it in the browser where you're signed in proves the address; your password stays.
 */
/**
 * Whether `path` is a page of the editor: a path that, opened from the editor's origin, stays on
 * it. A browser reads `\` as `/` and drops tabs and line breaks, so `/\evil.com` and
 * `/<tab>/evil.com` leave for another site; those, and anything that isn't a path, are refused.
 * It's resolved the way a browser would, against a stand-in origin: a path stays on one origin
 * exactly when it stays on any.
 */
export function isEditorPath(path: string): boolean {
  if (!path.startsWith("/") || path.includes("\\")) return false;
  const origin = "https://editor.invalid";
  try {
    return new URL(path, origin).origin === origin;
  } catch {
    return false;
  }
}

export const EmailConfirmationRequest = z
  .strictObject({
    /** The editor page to land on once the link is opened: a path, such as `/w/…/templates/…`. */
    redirect: z
      .string()
      .max(500)
      .refine(isEditorPath, "The page to land on must be a path of the editor, such as /w/…")
      .optional(),
  })
  .openapi("EmailConfirmationRequest");

export const EmailConfirmation = z
  .object({
    /** Your sign-in email. */
    email: z.string(),
    /** True when it was confirmed already, so nothing was emailed. */
    confirmed: z.boolean(),
  })
  .openapi("EmailConfirmation");

export const sendEmailConfirmation = createRoute({
  method: "post",
  path: "/v1/email-confirmation",
  summary: "Email yourself the link that confirms your sign-in email (signed in)",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: EmailConfirmationRequest } },
    },
  },
  responses: {
    200: {
      description: "The link was emailed, or the email was confirmed already.",
      content: { "application/json": { schema: EmailConfirmation } },
    },
    400: { description: "Invalid input.", content: { "application/json": { schema: ErrorBody } } },
    401: { description: "Not signed in.", content: { "application/json": { schema: ErrorBody } } },
    403: {
      description: "Only a signed-in person, never a key, confirms an email.",
      content: { "application/json": { schema: ErrorBody } },
    },
    429: {
      description: "Too many links asked for in the last hour.",
      content: { "application/json": { schema: RateLimited } },
    },
  },
});

export type EmailConfirmation = z.infer<typeof EmailConfirmation>;
