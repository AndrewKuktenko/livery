/**
 * @liverymail/send-mailgun: a `liverymail` send adapter for Mailgun's HTTP API. It calls the
 * Messages API with plain `fetch`, so it adds no dependencies.
 *
 * ```ts
 * import { createLivery } from "liverymail";
 * import { mailgunAdapter } from "@liverymail/send-mailgun";
 *
 * const livery = createLivery({
 *   apiKey: process.env.LIVERY_SEND_KEY!,
 *   adapter: mailgunAdapter({ apiKey: process.env.MAILGUN_KEY!, domain: "mg.example.com" }),
 * });
 * ```
 */
import type { EmailAddress, SendAdapter } from "liverymail";

export interface MailgunOptions {
  /** A Mailgun sending or private API key. */
  apiKey: string;
  /** The sending domain configured in Mailgun, such as `mg.example.com`. */
  domain: string;
  /** Defaults to the US region. Use `https://api.eu.mailgun.net` for a domain in the EU region. */
  baseUrl?: string;
  /** Inject a custom `fetch` for proxies, tests or unusual runtimes. Defaults to the global. */
  fetch?: typeof fetch;
}

const DEFAULT_BASE_URL = "https://api.mailgun.net";

export function mailgunAdapter(options: MailgunOptions): SendAdapter {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const url = new URL(
    `/v3/${encodeURIComponent(options.domain)}/messages`,
    options.baseUrl ?? DEFAULT_BASE_URL,
  );
  const authorization = `Basic ${btoa(`api:${options.apiKey}`)}`;

  return {
    async deliver(email) {
      const form = new FormData();
      form.append("from", formatAddress(email.from));
      for (const recipient of email.to) form.append("to", recipient);
      form.append("subject", email.subject);
      form.append("html", email.html);
      if (email.text !== undefined) form.append("text", email.text);
      if (email.replyTo) form.append("h:Reply-To", formatAddress(email.replyTo));

      const response = await fetchFn(url, {
        method: "POST",
        headers: { authorization, accept: "application/json" },
        body: form,
      });
      if (!response.ok) {
        throw new Error(`Mailgun returned ${response.status}: ${await errorMessage(response)}`);
      }
      // It was accepted: a body that isn't JSON only means no ID, never a failed send.
      const body = (await response.json().catch(() => ({}))) as { id?: string };
      return body.id === undefined ? {} : { id: body.id };
    },
  };
}

/**
 * `"Name" <address>`. The display name is quoted so commas and other specials are safe, and
 * line breaks are folded to spaces so a Theme value can't add a header.
 */
function formatAddress({ name, address }: EmailAddress): string {
  if (!name) return address;
  const quoted = name.replaceAll(/[\r\n]+/g, " ").replaceAll(/["\\]/g, (char) => `\\${char}`);
  return `"${quoted}" <${address}>`;
}

async function errorMessage(response: Response): Promise<string> {
  const body = await response.text();
  try {
    const { message } = JSON.parse(body) as { message?: unknown };
    if (typeof message === "string") return message;
  } catch {
    // Not JSON: Mailgun answers 401 with plain text.
  }
  return body.slice(0, 200);
}
