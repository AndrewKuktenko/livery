import { describe, expect, test } from "vitest";
import { Hono } from "hono";
import { mailgunAdapter } from "@liverymail/send-mailgun";
import type { OutgoingEmail } from "liverymail";

interface ReceivedRequest {
  url: string;
  authorization: string | undefined;
  contentType: string | undefined;
  fields: [string, string][];
}

/**
 * A fake Mailgun Messages API (`POST /v3/{domain}/messages`), injected through `fetch`.
 * No port, no network. It accepts the key `key-test` and answers like Mailgun.
 */
function createFakeMailgun(options: { status?: number } = {}) {
  const requests: ReceivedRequest[] = [];
  const app = new Hono();
  app.post("/v3/:domain/messages", async (c) => {
    const form = await c.req.formData();
    requests.push({
      url: c.req.url,
      authorization: c.req.header("authorization"),
      contentType: c.req.header("content-type"),
      fields: [...form.entries()].map(([name, value]) => [
        name,
        typeof value === "string" ? value : `file:${value.name}`,
      ]),
    });
    if (c.req.header("authorization") !== `Basic ${btoa("api:key-test")}`) {
      return c.text("Forbidden", 401);
    }
    if (options.status) return c.json({ message: "Domain not found" }, 400);
    return c.json({ id: "<20261105.1@mg.acme.example>", message: "Queued. Thank you." });
  });
  const fakeFetch: typeof fetch = async (input, init) => app.fetch(new Request(input, init));
  return { requests, fetch: fakeFetch };
}

const email: OutgoingEmail = {
  from: { name: "Acme Bookings", address: "bookings@acme.example" },
  replyTo: { address: "help@acme.example" },
  to: ["ada@example.com", "grace@example.com"],
  subject: "Booking B-1042 is confirmed",
  html: "<p>Hi Ada</p>",
  text: "Hi Ada",
};

describe("mailgunAdapter()", () => {
  test("posts the email to Mailgun's Messages API as form data with Basic auth", async () => {
    const mailgun = createFakeMailgun();
    const adapter = mailgunAdapter({
      apiKey: "key-test",
      domain: "mg.acme.example",
      fetch: mailgun.fetch,
    });

    const receipt = await adapter.deliver(email);

    expect(receipt).toEqual({ id: "<20261105.1@mg.acme.example>" });
    expect(mailgun.requests).toHaveLength(1);
    const [request] = mailgun.requests as [ReceivedRequest];
    expect(request.url).toBe("https://api.mailgun.net/v3/mg.acme.example/messages");
    expect(request.contentType).toMatch(/^multipart\/form-data/);
    expect(request.fields).toEqual([
      ["from", '"Acme Bookings" <bookings@acme.example>'],
      ["to", "ada@example.com"],
      ["to", "grace@example.com"],
      ["subject", "Booking B-1042 is confirmed"],
      ["html", "<p>Hi Ada</p>"],
      ["text", "Hi Ada"],
      ["h:Reply-To", "help@acme.example"],
    ]);
  });

  test("sends a bare sender address and no reply-to or text when the email has none", async () => {
    const mailgun = createFakeMailgun();
    const adapter = mailgunAdapter({
      apiKey: "key-test",
      domain: "mg.acme.example",
      fetch: mailgun.fetch,
    });

    await adapter.deliver({
      from: { address: "bookings@acme.example" },
      to: ["ada@example.com"],
      subject: "Hi",
      html: "<p>Hi</p>",
    });

    expect(mailgun.requests[0]?.fields).toEqual([
      ["from", "bookings@acme.example"],
      ["to", "ada@example.com"],
      ["subject", "Hi"],
      ["html", "<p>Hi</p>"],
    ]);
  });

  test("formats a reply-to with a name the way it formats the sender", async () => {
    const mailgun = createFakeMailgun();
    const adapter = mailgunAdapter({
      apiKey: "key-test",
      domain: "mg.acme.example",
      fetch: mailgun.fetch,
    });

    await adapter.deliver({
      ...email,
      replyTo: { name: 'Acme "Help"\r\nBcc: x', address: "help@acme.example" },
    });

    expect(mailgun.requests[0]?.fields.at(-1)).toEqual([
      "h:Reply-To",
      '"Acme \\"Help\\" Bcc: x" <help@acme.example>',
    ]);
  });

  test("escapes quotes and backslashes in the sender name and folds line breaks", async () => {
    const mailgun = createFakeMailgun();
    const adapter = mailgunAdapter({
      apiKey: "key-test",
      domain: "mg.acme.example",
      fetch: mailgun.fetch,
    });

    await adapter.deliver({
      ...email,
      from: { name: 'Acme "Bookings" \\ Co\r\nBcc: x', address: "b@acme.example" },
    });

    expect(mailgun.requests[0]?.fields[0]).toEqual([
      "from",
      '"Acme \\"Bookings\\" \\\\ Co Bcc: x" <b@acme.example>',
    ]);
  });

  test("uses another region's base URL, such as the EU", async () => {
    const mailgun = createFakeMailgun();
    const adapter = mailgunAdapter({
      apiKey: "key-test",
      domain: "mg.acme.example",
      baseUrl: "https://api.eu.mailgun.net",
      fetch: mailgun.fetch,
    });

    await adapter.deliver(email);

    expect(mailgun.requests[0]?.url).toBe("https://api.eu.mailgun.net/v3/mg.acme.example/messages");
  });

  test("rejects with Mailgun's status and message when Mailgun refuses the email", async () => {
    const wrongKey = mailgunAdapter({
      apiKey: "key-wrong",
      domain: "mg.acme.example",
      fetch: createFakeMailgun().fetch,
    });
    const refused = mailgunAdapter({
      apiKey: "key-test",
      domain: "mg.acme.example",
      fetch: createFakeMailgun({ status: 400 }).fetch,
    });

    await expect(wrongKey.deliver(email)).rejects.toThrow(/Mailgun returned 401: Forbidden/);
    await expect(refused.deliver(email)).rejects.toThrow(/Mailgun returned 400: Domain not found/);
  });

  test("an accepted email whose answer isn't JSON is delivered, with no ID", async () => {
    const adapter = mailgunAdapter({
      apiKey: "key-test",
      domain: "mg.acme.example",
      fetch: async () => new Response("Queued", { status: 200 }),
    });

    await expect(adapter.deliver(email)).resolves.toEqual({});
  });
});
