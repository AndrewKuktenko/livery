import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, test } from "vitest";
import { simpleParser, type ParsedMail } from "mailparser";
import { SMTPServer } from "smtp-server";
import { smtpAdapter } from "@liverymail/send-smtp";
import type { OutgoingEmail } from "liverymail";

/** What a local SMTP server received: the envelope and the parsed email. */
interface Received {
  envelope: { from: string; to: string[] };
  mail: ParsedMail;
}

interface LocalSmtpServer {
  url: string;
  received: Received[];
  close(): Promise<void>;
}

/**
 * A real SMTP server on 127.0.0.1 with a random port. `reject` refuses every recipient;
 * `refuse` refuses only those addresses.
 */
async function startSmtpServer(
  options: { reject?: string; refuse?: string[] } = {},
): Promise<LocalSmtpServer> {
  const received: Received[] = [];
  const server = new SMTPServer({
    authOptional: true,
    // No certificate here, so don't offer STARTTLS.
    disabledCommands: ["STARTTLS"],
    logger: false,
    onRcptTo(address, _session, callback) {
      if (options.reject || options.refuse?.includes(address.address)) {
        const message = options.reject ?? "No such user";
        callback(Object.assign(new Error(message), { responseCode: 550 }));
        return;
      }
      callback();
    },
    onData(stream, session, callback) {
      simpleParser(stream).then(
        (mail) => {
          const envelope = session.envelope;
          received.push({
            envelope: {
              from: envelope.mailFrom ? envelope.mailFrom.address : "",
              to: envelope.rcptTo.map((r) => r.address),
            },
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

const email: OutgoingEmail = {
  from: { name: "Acme Bookings", address: "bookings@acme.example" },
  replyTo: { address: "help@acme.example" },
  to: ["ada@example.com", "grace@example.com"],
  subject: "Booking B-1042 is confirmed",
  html: "<p>Hi Ada, café at 9?</p>",
  text: "Hi Ada, café at 9?",
};

let server: LocalSmtpServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

describe("smtpAdapter()", () => {
  test("delivers the email to an SMTP server with the sender, reply-to, recipients and both bodies", async () => {
    server = await startSmtpServer();
    const adapter = smtpAdapter(server.url);

    const receipt = await adapter.deliver(email);

    expect(server.received).toHaveLength(1);
    const [{ envelope, mail }] = server.received as [Received];
    expect(envelope).toEqual({
      from: "bookings@acme.example",
      to: ["ada@example.com", "grace@example.com"],
    });
    expect(mail.from?.value).toEqual([{ name: "Acme Bookings", address: "bookings@acme.example" }]);
    expect(mail.replyTo?.value).toEqual([{ name: "", address: "help@acme.example" }]);
    expect(mail.subject).toBe("Booking B-1042 is confirmed");
    expect(mail.html).toBe("<p>Hi Ada, café at 9?</p>");
    expect(mail.text?.trim()).toBe("Hi Ada, café at 9?");
    expect(receipt.id).toBe(mail.messageId);
  });

  test("sends a sender without a name and no Reply-To header when the email has none", async () => {
    server = await startSmtpServer();
    const adapter = smtpAdapter(server.url);

    await adapter.deliver({
      from: { address: "bookings@acme.example" },
      to: ["ada@example.com"],
      subject: "Hi",
      html: "<p>Hi</p>",
    });

    const [{ mail }] = server.received as [Received];
    expect(mail.from?.value).toEqual([{ name: "", address: "bookings@acme.example" }]);
    expect(mail.replyTo).toBeUndefined();
  });

  test("sends a reply-to with a name the way it sends the sender", async () => {
    server = await startSmtpServer();
    const adapter = smtpAdapter(server.url);

    await adapter.deliver({
      ...email,
      replyTo: { name: "Acme Help", address: "help@acme.example" },
    });

    const [{ mail }] = server.received as [Received];
    expect(mail.replyTo?.value).toEqual([{ name: "Acme Help", address: "help@acme.example" }]);
  });

  test("rejects when the SMTP server refuses the email", async () => {
    server = await startSmtpServer({ reject: "Mailbox unavailable" });
    const adapter = smtpAdapter(server.url);

    await expect(adapter.deliver(email)).rejects.toThrow(/Mailbox unavailable/);
    expect(server.received).toEqual([]);
  });

  test("when the server refuses some recipients, the receipt lists them and the rest get the email", async () => {
    server = await startSmtpServer({ refuse: ["grace@example.com"] });
    const adapter = smtpAdapter(server.url);

    const receipt = await adapter.deliver(email);

    expect(receipt.rejected).toEqual(["grace@example.com"]);
    expect(server.received.map((r) => r.envelope.to)).toEqual([["ada@example.com"]]);
  });

  test("a receipt with every recipient accepted has no rejected list", async () => {
    server = await startSmtpServer();

    const receipt = await smtpAdapter(server.url).deliver(email);

    expect(receipt).not.toHaveProperty("rejected");
  });

  test("a string that isn't an smtp:// or smtps:// URL is refused when the adapter is made", () => {
    for (const transport of ["smtp//nope", "smtp.example.com", "https://smtp.example.com", ""]) {
      expect(() => smtpAdapter(transport)).toThrow(
        "smtpAdapter() needs an SMTP URL such as smtps://user:pass@smtp.example.com:465, or Nodemailer's SMTP options",
      );
    }
  });
});
