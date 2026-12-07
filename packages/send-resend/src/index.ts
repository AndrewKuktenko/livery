/**
 * @liverymail/send-resend: a `liverymail` send adapter for Resend's HTTP API. It calls the Send
 * Email API (`POST /emails`) with plain `fetch`, so it adds no dependencies.
 *
 * ```ts
 * import { createLivery } from "liverymail";
 * import { resendAdapter } from "@liverymail/send-resend";
 *
 * const livery = createLivery({
 *   apiKey: process.env.LIVERY_SEND_KEY!,
 *   adapter: resendAdapter({ apiKey: process.env.RESEND_API_KEY! }),
 * });
 * ```
 */
import type { EmailAddress, SendAdapter } from "liverymail";

export interface ResendOptions {
  /** A Resend API key with sending access (`re_…`). */
  apiKey: string;
  /** Defaults to `https://api.resend.com`. Set it only for a proxy in front of Resend. */
  baseUrl?: string;
  /** Inject a custom `fetch` for proxies, tests or unusual runtimes. Defaults to the global. */
  fetch?: typeof fetch;
}

const DEFAULT_BASE_URL = "https://api.resend.com";

export function resendAdapter(options: ResendOptions): SendAdapter {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const url = new URL("/emails", options.baseUrl ?? DEFAULT_BASE_URL);
  const authorization = `Bearer ${options.apiKey}`;

  return {
    async deliver(email) {
      const response = await fetchFn(url, {
        method: "POST",
        headers: {
          authorization,
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          from: formatAddress(email.from),
          to: email.to,
          ...(email.replyTo && { reply_to: formatAddress(email.replyTo) }),
          subject: email.subject,
          html: email.html,
          ...(email.text !== undefined && { text: email.text }),
        }),
      });
      if (!response.ok) {
        throw new Error(`Resend returned ${response.status}: ${await errorMessage(response)}`);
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
    // Not JSON, such as a proxy's error page.
  }
  return body.slice(0, 200);
}
