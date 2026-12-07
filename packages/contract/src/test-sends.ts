import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";
import { PreviewRequest } from "./preview.ts";
import { PublishFailure } from "./publish.ts";
import { Locale } from "./slot.ts";
import { VersionCheck } from "./version.ts";

/**
 * Test sends: a member emails one Template, rendered from the current drafts, to their own sign-in
 * email, another person of the Workspace's confirmed sign-in email (docs/adr/0086), or one of their
 * own test addresses. A test address must first be confirmed through a link emailed to it; the
 * sign-in email needs no test address, once it's proven (docs/adr/0057, 0071). Test sends go
 * out through Livery's own sender, are rate-limited per member and per Workspace, and are marked
 * as tests in the subject. There is no way to name a list or an unconfirmed address.
 */

const jsonBody = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});
const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});

/** One email address. Lists, display names and anything with a comma are refused. */
export const EmailAddress = z.email().max(254).openapi({ example: "ada@example.com" });

/** A member's own test address. Other members' addresses are never listed or usable. */
export const TestAddress = z
  .object({
    addressId: z.uuid(),
    email: EmailAddress,
    /** True once the link emailed to the address was confirmed. Only then can it get test sends. */
    verified: z.boolean(),
    createdAt: z.iso.datetime(),
    verifiedAt: z.iso.datetime().nullable(),
  })
  .openapi("TestAddress");

/**
 * Another person of the Workspace whose sign-in email is confirmed: a test goes to them with
 * nothing more to confirm (docs/adr/0086).
 */
export const TestPerson = z
  .object({ email: EmailAddress, name: z.string().optional() })
  .openapi("TestPerson");

/** Refused because a limit was reached. Retry after `retryAfter` seconds. */
export const RateLimited = z
  .object({
    error: z.object({
      code: z.literal("rate_limited"),
      message: z.string(),
      retryAfter: z.number().int().positive(),
    }),
  })
  .openapi("RateLimited");

export const listTestAddresses = createRoute({
  method: "get",
  path: "/v1/test-addresses",
  summary: "Your own test addresses, confirmed or not, and the Workspace's people tests can go to",
  responses: {
    200: json(
      "Your test addresses, oldest first, and the other people of the Workspace a test can go to.",
      z.object({ addresses: z.array(TestAddress), people: z.array(TestPerson) }),
    ),
  },
});

export const addTestAddress = createRoute({
  method: "post",
  path: "/v1/test-addresses",
  summary:
    "Add a test address (or resend its confirmation). A link is emailed to it; test sends reach it once the link is confirmed.",
  request: { body: jsonBody(z.strictObject({ email: EmailAddress })) },
  responses: {
    200: json("Already confirmed; nothing was sent.", TestAddress),
    201: json("Added or re-sent; the confirmation link was emailed.", TestAddress),
    400: json("Not one email address.", ErrorBody),
    422: json("You have the most test addresses a member may have.", ErrorBody),
    429: json("Too many confirmation emails for now.", RateLimited),
    502: json("The confirmation email could not be sent.", ErrorBody),
  },
});

export const removeTestAddress = createRoute({
  method: "delete",
  path: "/v1/test-addresses/{addressId}",
  summary: "Remove one of your test addresses",
  request: { params: z.object({ addressId: z.uuid() }) },
  responses: {
    204: { description: "Removed." },
    404: json("You have no such test address.", ErrorBody),
  },
});

/**
 * One Template to your sign-in email or one of your confirmed test addresses, rendered from the
 * current drafts as
 * `POST /v1/preview` renders it. Unknown fields (`cc`, `bcc`, `recipients`, ...) are refused.
 */
export const TestSendRequest = z
  .strictObject({
    /** Your sign-in email, or one of your confirmed test addresses. */
    to: EmailAddress,
    ...PreviewRequest.shape,
  })
  .openapi("TestSendRequest");

export const TestSend = z
  .object({
    /** The sender's message ID. */
    messageId: z.string(),
    to: EmailAddress,
    /** The subject as sent: the rendered subject, marked as a test. */
    subject: z.string(),
    /** The locale rendered. */
    locale: Locale,
    sentAt: z.iso.datetime(),
    /**
     * What the publish checks found in the email as it was sent: a test goes out with the
     * problems that only hold a publish back (`level: "error"`), and says what they are
     * (docs/adr/0092).
     */
    checks: z.array(VersionCheck),
  })
  .openapi("TestSend");

/**
 * The checks whose errors leave no email to send as the draft stands: a Body design the email
 * can't be built from (it would go out without it), and a sender a mail server would refuse.
 */
const TEST_SEND_STOPPERS: readonly VersionCheck["check"][] = ["design", "sender"];

/**
 * Whether drafts a publish refuses with `code` and `checks` can still be sent as a test
 * (docs/adr/0092): the email was made (`checks_failed`: every other code is a draft that doesn't
 * compile), none of its errors is one of the stoppers, and none is about an address that could
 * harm whoever opens the email (`unsafe`). The API decides a test send with this,
 * and the editor reads a refused preview with it, so Send test is never offered and then refused.
 */
export function canSendTest(code: string, checks: readonly VersionCheck[]): boolean {
  return (
    code === "checks_failed" &&
    !checks.some(
      (check) =>
        check.level === "error" &&
        (TEST_SEND_STOPPERS.includes(check.check) || check.unsafe === true),
    )
  );
}

export const sendTest = createRoute({
  method: "post",
  path: "/v1/test-sends",
  summary:
    "Email one Template, rendered from the current drafts, to your sign-in email or one of your confirmed test addresses, marked as a test",
  request: { body: jsonBody(TestSendRequest) },
  responses: {
    201: json("Sent.", TestSend),
    400: json("Invalid input: not one address, or unknown fields.", ErrorBody),
    403: json(
      "`to` is your sign-in email, not yet confirmed (`email_not_verified`), or it's neither that, nor a person of the Workspace with a confirmed email, nor one of your confirmed test addresses (`address_not_verified`).",
      ErrorBody,
    ),
    404: json("No such Template in this Workspace.", ErrorBody),
    422: json(
      "The email can't be made from the drafts (`checks` says why), or it failed to render (`render_failed`). Problems that only hold a publish back don't refuse a test: they come back in its `checks`.",
      PublishFailure,
    ),
    429: json("Too many test sends from you or this Workspace in the last hour.", RateLimited),
    502: json("The email could not be sent (`send_failed`).", ErrorBody),
  },
});

export type TestSendRequest = z.infer<typeof TestSendRequest>;
export type TestSend = z.infer<typeof TestSend>;
export type EmailAddress = z.infer<typeof EmailAddress>;
export type TestAddress = z.infer<typeof TestAddress>;
export type RateLimited = z.infer<typeof RateLimited>;
