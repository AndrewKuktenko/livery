import type { AddressInfo } from "node:net";
import { simpleParser, type ParsedMail } from "mailparser";
import { SMTPServer } from "smtp-server";

export interface LocalSmtpServer {
  /** `smtp://127.0.0.1:<port>`, for `smtpAdapter()`. */
  url: string;
  port: number;
  received: { to: string[]; mail: ParsedMail }[];
  close(): Promise<void>;
}

/** A real SMTP server on 127.0.0.1 and a free port. `refuse` lists recipients it turns down. */
export async function startSmtpServer(refuse: string[] = []): Promise<LocalSmtpServer> {
  const received: LocalSmtpServer["received"] = [];
  const server = new SMTPServer({
    authOptional: true,
    // No certificate here, so don't offer STARTTLS.
    disabledCommands: ["STARTTLS"],
    logger: false,
    onRcptTo(address, _session, callback) {
      if (refuse.includes(address.address)) {
        callback(Object.assign(new Error("No such user"), { responseCode: 550 }));
        return;
      }
      callback();
    },
    onData(stream, session, callback) {
      simpleParser(stream).then(
        (mail) => {
          received.push({ to: session.envelope.rcptTo.map((r) => r.address), mail });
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
    port,
    received,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
