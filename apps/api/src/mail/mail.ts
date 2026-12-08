/**
 * Livery's own outgoing mail: magic links, invitations, test-address confirmations and test
 * sends, and built-in sending's emails (`POST /v1/send`, sending.ts). A customer's own provider
 * goes through the send adapters instead (providers.ts).
 *
 * A `MailSender` delivers one email to one address; there is no way to hand it a list. In
 * production it is SES (`ses.ts`); in tests and development it is a `MemoryOutbox`.
 */
import { randomUUID } from "node:crypto";
import type { Mailer } from "../auth/better-auth.ts";

export interface OutgoingMail {
  /** An address or `Name <address>`, on a domain Livery's SES identity covers. */
  from: string;
  /** Where replies go, an address or `Name <address>`: built-in sending's Theme reply-to. */
  replyTo?: string;
  /** Exactly one recipient. */
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Labels for tracing a send in SES events (SES message tags): letters, digits, `_`, `-`. */
  tags?: Record<string, string>;
}

export interface MailSender {
  send(mail: OutgoingMail): Promise<{ messageId: string }>;
}

/** The mail could not be handed to the transport. `code` is the transport's reason. */
export class MailError extends Error {
  override readonly name = "MailError";
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface SentMail extends OutgoingMail {
  messageId: string;
  sentAt: Date;
}

/** Keeps every email in memory instead of sending it, oldest first. For tests and development. */
export interface MemoryOutbox extends MailSender {
  readonly sent: SentMail[];
}

export function createMemoryOutbox(
  options: { onSend?: (mail: SentMail) => void } = {},
): MemoryOutbox {
  const sent: SentMail[] = [];
  return {
    sent,
    async send(mail) {
      const kept = { ...mail, messageId: randomUUID(), sentAt: new Date() };
      sent.push(kept);
      options.onSend?.(kept);
      return { messageId: kept.messageId };
    },
  };
}

/** `"Name" <address>`, the name quoted and folded so it can't add a header. */
export function formatAddress(name: string, address: string): string {
  const quoted = name.replaceAll(/[\r\n]+/g, " ").replaceAll(/["\\]/g, (char) => `\\${char}`);
  return `"${quoted}" <${address}>`;
}

/** The address of `Name <address>`, or the whole of a bare address. */
export function addressOf(mailbox: string): string {
  return /<([^>]+)>\s*$/.exec(mailbox)?.[1] ?? mailbox.trim();
}

/** Auth's `Mailer` on top of a sender, from one fixed address. */
export function mailerFrom(sender: MailSender, from: string): Mailer {
  return {
    async send(mail) {
      await sender.send({ ...mail, from });
    },
  };
}

/** Refuses every email. Production without SES settings uses it, so nothing lands in logs. */
export const noMailSender: MailSender = {
  async send() {
    throw new MailError("not_configured", "No mail transport is configured");
  },
};
