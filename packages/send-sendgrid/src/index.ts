/**
 * @liverymail/send-sendgrid: a `liverymail` send adapter for SendGrid's v3 Mail Send API
 * (`POST /v3/mail/send`). It calls the API with plain `fetch`, so it adds no dependencies.
 *
 * ```ts
 * import { createLivery } from "liverymail";
 * import { sendgridAdapter } from "@liverymail/send-sendgrid";
 *
 * const livery = createLivery({
 *   apiKey: process.env.LIVERY_SEND_KEY!,
 *   adapter: sendgridAdapter({ apiKey: process.env.SENDGRID_API_KEY! }),
 * });
 * ```
 */
import type { EmailAddress, SendAdapter } from "liverymail";

export interface SendGridOptions {
  /** A SendGrid API key with Mail Send access (`SG.…`). */
  apiKey: string;
  /**
   * Defaults to `https://api.sendgrid.com`. An EU regional subuser's key needs
   * `https://api.eu.sendgrid.com`.
   */
  baseUrl?: string;
  /** Inject a custom `fetch` for proxies, tests or unusual runtimes. Defaults to the global. */
  fetch?: typeof fetch;
}

const DEFAULT_BASE_URL = "https://api.sendgrid.com";

/** SendGrid's address object: `{ email, name? }`. */
interface SendGridAddress {
  email: string;
  name?: string;
}

export function sendgridAdapter(options: SendGridOptions): SendAdapter {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const url = new URL("/v3/mail/send", options.baseUrl ?? DEFAULT_BASE_URL);
  const authorization = `Bearer ${options.apiKey}`;

  return {
    async deliver(email) {
      // SendGrid wants text/plain first when there are both.
      const content = [
        ...(email.text !== undefined ? [{ type: "text/plain", value: email.text }] : []),
        { type: "text/html", value: email.html },
      ];
      const response = await fetchFn(url, {
        method: "POST",
        headers: {
          authorization,
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          // One personalization: one email that every recipient gets, as with the other adapters.
          personalizations: [{ to: email.to.map(parseRecipient) }],
          from: toSendGrid(email.from),
          ...(email.replyTo && { reply_to: toSendGrid(email.replyTo) }),
          subject: email.subject,
          content,
        }),
      });
      if (!response.ok) {
        throw new Error(`SendGrid returned ${response.status}: ${await errorMessage(response)}`);
      }
      const id = response.headers.get("x-message-id");
      return id ? { id } : {};
    },
  };
}

/** SendGrid's own field rejects line breaks; fold them so a Theme value can't break a header. */
function toSendGrid({ name, address }: EmailAddress): SendGridAddress {
  const folded = name?.replaceAll(/[\r\n]+/g, " ").trim();
  return folded ? { email: address, name: folded } : { email: address };
}

/** `ada@example.com`, `Ada <ada@example.com>` or `"Lovelace, Ada" <ada@example.com>`. */
function parseRecipient(recipient: string): SendGridAddress {
  const named = /^(.*)<([^<>]+)>\s*$/.exec(recipient);
  if (!named) return { email: recipient.trim() };
  const name = named[1]!
    .trim()
    .replace(/^"(.*)"$/, "$1")
    .replaceAll(/\\(.)/g, "$1");
  return toSendGrid({ name, address: named[2]!.trim() });
}

async function errorMessage(response: Response): Promise<string> {
  const body = await response.text();
  try {
    const { errors } = JSON.parse(body) as { errors?: { message?: unknown }[] };
    const messages = (errors ?? []).flatMap(({ message }) =>
      typeof message === "string" ? [message] : [],
    );
    if (messages.length > 0) return messages.join("; ");
  } catch {
    // Not JSON, such as a proxy's error page.
  }
  return body.slice(0, 200);
}
