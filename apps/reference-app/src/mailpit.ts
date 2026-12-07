/**
 * Reads Mailpit's inbox over its HTTP API (`/api/v1/messages`), for the smoke test.
 * Mailpit accepts SMTP on port 1025 and serves the API and web UI on 8025.
 */
import type { ReceivedEmail } from "./arrivals.ts";

interface MailpitAddress {
  Name: string;
  Address: string;
}

interface MailpitSummary {
  From: MailpitAddress | null;
  To: MailpitAddress[] | null;
  Subject: string;
}

export interface Mailpit {
  /** Deletes every message. */
  clear(): Promise<void>;
  /** Every message in the inbox (up to 1,000), newest first. */
  received(): Promise<ReceivedEmail[]>;
  /** Polls until `count` messages are in, or `timeoutMs` passes; returns what is there. */
  waitFor(count: number, timeoutMs: number): Promise<ReceivedEmail[]>;
}

export function mailpit(
  baseUrl: string,
  fetchImpl: typeof fetch = globalThis.fetch,
  options: { pollMs?: number } = {},
): Mailpit {
  const pollMs = options.pollMs ?? 250;

  async function call(method: string, path: string): Promise<Response> {
    const response = await fetchImpl(new URL(path, baseUrl), { method });
    if (!response.ok) throw new Error(`Mailpit ${method} ${path} returned ${response.status}`);
    return response;
  }

  async function received(): Promise<ReceivedEmail[]> {
    const body = (await (await call("GET", "/api/v1/messages?limit=1000")).json()) as {
      messages: MailpitSummary[];
    };
    return body.messages.map((message) => ({
      to: (message.To ?? []).map((to) => to.Address),
      from: message.From?.Address ?? "",
      subject: message.Subject,
    }));
  }

  return {
    async clear() {
      await call("DELETE", "/api/v1/messages");
    },
    received,
    async waitFor(count, timeoutMs) {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const emails = await received();
        if (emails.length >= count || Date.now() >= deadline) return emails;
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }
    },
  };
}
