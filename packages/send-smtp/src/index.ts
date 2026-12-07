/**
 * @liverymail/send-smtp: a `liverymail` send adapter for any SMTP server, built on Nodemailer.
 *
 * ```ts
 * import { createLivery } from "liverymail";
 * import { smtpAdapter } from "@liverymail/send-smtp";
 *
 * const livery = createLivery({
 *   apiKey: process.env.LIVERY_SEND_KEY!,
 *   adapter: smtpAdapter("smtps://user:pass@smtp.example.com"),
 * });
 * ```
 */
import { createTransport, type SMTPTransportOptions } from "nodemailer";
import type { SendAdapter } from "liverymail";

/**
 * Delivers through an SMTP server. Pass an SMTP URL (`smtp://`, `smtps://`) or Nodemailer's
 * SMTP transport options (host, port, auth, pool, TLS and so on). Throws at once for a string
 * that isn't an SMTP URL.
 *
 * `deliver()` rejects when the server refuses the email or every recipient. When it refuses
 * only some, the email goes to the rest and the receipt's `rejected` lists the refused ones.
 */
export function smtpAdapter(transport: string | SMTPTransportOptions): SendAdapter {
  if (typeof transport === "string") checkSmtpUrl(transport);
  const transporter = createTransport(transport);
  return {
    async deliver(email) {
      const info = await transporter.sendMail({
        from: email.from,
        to: email.to,
        ...(email.replyTo && { replyTo: email.replyTo }),
        subject: email.subject,
        html: email.html,
        ...(email.text !== undefined && { text: email.text }),
      });
      const { rejected } = info;
      return { id: info.messageId, ...(rejected.length > 0 && { rejected }) };
    },
  };
}

/** The URL can hold a password, so the message never repeats it. */
function checkSmtpUrl(url: string): void {
  let protocol: string | undefined;
  try {
    protocol = new URL(url).protocol;
  } catch {
    // Not a URL at all, such as "smtp//host".
  }
  if (protocol !== "smtp:" && protocol !== "smtps:") {
    throw new TypeError(
      "smtpAdapter() needs an SMTP URL such as smtps://user:pass@smtp.example.com:465, or Nodemailer's SMTP options. The string given isn't an smtp:// or smtps:// URL.",
    );
  }
}
