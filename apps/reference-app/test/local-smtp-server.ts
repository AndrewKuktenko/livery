import type { AddressInfo } from "node:net";
import { simpleParser, type ParsedMail } from "mailparser";
import { SMTPServer } from "smtp-server";
import type { ReceivedEmail } from "../src/arrivals.ts";

/** What the local SMTP server received, parsed, with the envelope recipients. */
export interface LocalMessage extends ReceivedEmail {
  mail: ParsedMail;
}

export interface LocalSmtpServer {
  url: string;
  received: LocalMessage[];
  close(): Promise<void>;
}

/**
 * A real SMTP server on 127.0.0.1 with a random port: the no-Docker stand-in for Mailpit.
 * It reports what arrived in the same shape the Mailpit reader does.
 */
export async function startSmtpServer(): Promise<LocalSmtpServer> {
  const received: LocalMessage[] = [];
  const server = new SMTPServer({
    authOptional: true,
    // No certificate here, so don't offer STARTTLS.
    disabledCommands: ["STARTTLS"],
    logger: false,
    onData(stream, session, callback) {
      simpleParser(stream).then(
        (mail) => {
          received.push({
            to: session.envelope.rcptTo.map((r) => r.address),
            from: mail.from?.value[0]?.address ?? "",
            subject: mail.subject ?? "",
            mail,
          });
          callback();
        },
        (error: unknown) => callback(error as Error),
      );
    },
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.server.address() as AddressInfo;
  return {
    url: `smtp://127.0.0.1:${port}`,
    received,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
