import type { EmailAddress } from "@livery/render";
import type { RenderInput, RenderInputFor, TemplateKey } from "./template.ts";

/** A rendered email, addressed and ready for a provider. */
export interface OutgoingEmail {
  /** From the resolved Theme's sender name and sender address. */
  from: EmailAddress;
  /**
   * From the resolved Theme's reply-to, the same shape as `from`. Livery sets only `address`, as
   * the Theme has no reply-to name; an adapter formats `name` too when it's there. Absent when the
   * Theme doesn't set one.
   */
  replyTo?: EmailAddress;
  to: string[];
  subject: string;
  html: string;
  /** Plain-text alternative generated at publish. Absent only when it renders empty. */
  text?: string;
}

/** What the provider said about an accepted email. */
export interface DeliveryReceipt {
  /** The provider's ID for the email, such as an SMTP Message-ID. */
  id?: string;
  /**
   * Recipients the provider refused while accepting the email for the others. Absent when it
   * accepted every recipient; an adapter rejects when the provider refuses them all.
   */
  rejected?: string[];
}

/**
 * Delivers rendered emails through a provider. `send()` renders, then calls `deliver()` once
 * per email. Throw or reject when the provider refuses the email; `send()` turns that into a
 * failure result, so your code never sees the exception.
 *
 * `@liverymail/send-smtp`, `@liverymail/send-mailgun`, `@liverymail/send-ses`, `@liverymail/send-resend` and
 * `@liverymail/send-sendgrid` implement it. For any other provider, write
 * your own in a few lines:
 *
 * @example
 * ```ts
 * import { createLivery, type EmailAddress, type SendAdapter } from "liverymail";
 *
 * // `from` and `replyTo` have the same shape, so one function formats both.
 * const formatted = ({ name, address }: EmailAddress) =>
 *   name ? `${JSON.stringify(name)} <${address}>` : address;
 *
 * const postmark: SendAdapter = {
 *   async deliver(email) {
 *     const response = await fetch("https://api.postmarkapp.com/email", {
 *       method: "POST",
 *       headers: {
 *         "content-type": "application/json",
 *         "x-postmark-server-token": process.env.POSTMARK_TOKEN!,
 *       },
 *       body: JSON.stringify({
 *         From: formatted(email.from),
 *         To: email.to.join(", "),
 *         ReplyTo: email.replyTo && formatted(email.replyTo),
 *         Subject: email.subject,
 *         HtmlBody: email.html,
 *         TextBody: email.text,
 *       }),
 *     });
 *     if (!response.ok) throw new Error(`Postmark returned ${response.status}`);
 *     const { MessageID } = await response.json();
 *     return { id: MessageID };
 *   },
 * };
 *
 * const livery = createLivery({ apiKey: process.env.LIVERY_SEND_KEY!, adapter: postmark });
 * const result = await livery.send({ template: "booking.confirmed", data, to: "ada@example.com" });
 * if (!result.ok) console.error(result.stage, result.error);
 * ```
 */
export interface SendAdapter {
  deliver(email: OutgoingEmail): Promise<DeliveryReceipt>;
}

/** What `send()` takes: `render()`'s input, typed the same way, plus the recipients. */
export type SendInput<Templates = never> = RenderInput<Templates> & Recipients;

/** `send()`'s input for the Template `K` alone, as `RenderInputFor` is for `render()`. */
export type SendInputFor<Templates, K extends TemplateKey<Templates>> = RenderInputFor<
  Templates,
  K
> &
  Recipients;

export interface Recipients {
  /**
   * One recipient or several, each `ada@example.com` or `Ada <ada@example.com>`. No recipients,
   * or one that isn't an address, fails at the `"deliver"` stage before the adapter is called.
   */
  to: string | string[];
}

/**
 * `send()` never throws outside `strict` mode. Check `ok`: `stage` says whether rendering
 * (Livery's side) or delivery (the adapter or the provider) failed. Once rendered, `version` is
 * the Version that rendered, and `unknownLocale` (present only when `locale` isn't a locale tag, so en-US rendered) names the
 * locale asked for, as on `render()`.
 */
export type SendResult =
  | {
      ok: true;
      version: number;
      unknownLocale?: string;
      delivery: DeliveryReceipt;
    }
  | { ok: false; stage: "render"; error: Error }
  | {
      ok: false;
      stage: "deliver";
      version: number;
      unknownLocale?: string;
      error: Error;
    };
