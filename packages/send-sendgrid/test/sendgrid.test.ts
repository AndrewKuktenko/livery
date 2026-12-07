import { describe, expect, test } from "vitest";
import { Hono } from "hono";
import { sendgridAdapter } from "@liverymail/send-sendgrid";
import type { OutgoingEmail } from "liverymail";

interface ReceivedRequest {
  url: string;
  authorization: string | undefined;
  contentType: string | undefined;
  body: unknown;
}

/**
 * A fake SendGrid v3 Mail Send API (`POST /v3/mail/send`), injected through `fetch`. No port,
 * no network. It accepts the key `SG.test` and answers like SendGrid: 202 with an empty body
 * and the message ID in `X-Message-Id`.
 */
function createFakeSendGrid(options: { status?: number } = {}) {
  const requests: ReceivedRequest[] = [];
  const app = new Hono();
  app.post("/v3/mail/send", async (c) => {
    requests.push({
      url: c.req.url,
      authorization: c.req.header("authorization"),
      contentType: c.req.header("content-type"),
      body: await c.req.json(),
    });
    if (c.req.header("authorization") !== "Bearer SG.test") {
      return c.json(
        {
          errors: [
            {
              message: "The provided authorization grant is invalid, expired, or revoked",
              field: null,
              help: null,
            },
          ],
        },
        401,
      );
    }
    if (options.status) {
      return c.json(
        {
          errors: [
            {
              message: "The from address does not match a verified Sender Identity.",
              field: "from",
              help: null,
            },
          ],
        },
        options.status as 403,
      );
    }
    return c.body(null, 202, { "X-Message-Id": "W5SBJ7hHT5ixDDX_BFFDCw" });
  });
  const fakeFetch: typeof fetch = async (input, init) => app.fetch(new Request(input, init));
  return { requests, fetch: fakeFetch };
}

const email: OutgoingEmail = {
  from: { name: "Acme Bookings", address: "bookings@acme.example" },
  replyTo: { address: "help@acme.example" },
  to: ["ada@example.com", "Grace Hopper <grace@example.com>"],
  subject: "Booking B-1042 is confirmed",
  html: "<p>Hi Ada</p>",
  text: "Hi Ada",
};

describe("sendgridAdapter()", () => {
  test("posts the email to SendGrid's Mail Send API as JSON with the API key", async () => {
    const sendgrid = createFakeSendGrid();
    const adapter = sendgridAdapter({ apiKey: "SG.test", fetch: sendgrid.fetch });

    const receipt = await adapter.deliver(email);

    expect(receipt).toEqual({ id: "W5SBJ7hHT5ixDDX_BFFDCw" });
    expect(sendgrid.requests).toHaveLength(1);
    const [request] = sendgrid.requests as [ReceivedRequest];
    expect(request.url).toBe("https://api.sendgrid.com/v3/mail/send");
    expect(request.contentType).toBe("application/json");
    // One personalization: every recipient sees the others, as on one email.
    expect(request.body).toEqual({
      personalizations: [
        {
          to: [{ email: "ada@example.com" }, { email: "grace@example.com", name: "Grace Hopper" }],
        },
      ],
      from: { email: "bookings@acme.example", name: "Acme Bookings" },
      reply_to: { email: "help@acme.example" },
      subject: "Booking B-1042 is confirmed",
      // SendGrid wants text/plain before text/html.
      content: [
        { type: "text/plain", value: "Hi Ada" },
        { type: "text/html", value: "<p>Hi Ada</p>" },
      ],
    });
  });

  test("sends a bare sender address and no reply-to or text when the email has none", async () => {
    const sendgrid = createFakeSendGrid();
    const adapter = sendgridAdapter({ apiKey: "SG.test", fetch: sendgrid.fetch });

    await adapter.deliver({
      from: { address: "bookings@acme.example" },
      to: ["ada@example.com"],
      subject: "Hi",
      html: "<p>Hi</p>",
    });

    expect(sendgrid.requests[0]?.body).toEqual({
      personalizations: [{ to: [{ email: "ada@example.com" }] }],
      from: { email: "bookings@acme.example" },
      subject: "Hi",
      content: [{ type: "text/html", value: "<p>Hi</p>" }],
    });
  });

  test("a quoted display name loses its quotes", async () => {
    const sendgrid = createFakeSendGrid();
    const adapter = sendgridAdapter({ apiKey: "SG.test", fetch: sendgrid.fetch });

    await adapter.deliver({ ...email, to: ['"Hopper, Grace" <grace@example.com>'] });

    const body = sendgrid.requests[0]!.body as { personalizations: { to: unknown }[] };
    expect(body.personalizations[0]?.to).toEqual([
      { email: "grace@example.com", name: "Hopper, Grace" },
    ]);
  });

  test("rejects with SendGrid's own messages when it refuses the email", async () => {
    const sendgrid = createFakeSendGrid({ status: 403 });
    const adapter = sendgridAdapter({ apiKey: "SG.test", fetch: sendgrid.fetch });

    await expect(adapter.deliver(email)).rejects.toThrow(
      "SendGrid returned 403: The from address does not match a verified Sender Identity.",
    );
  });

  test("rejects with 401 for a wrong key, never repeating the key", async () => {
    const sendgrid = createFakeSendGrid();
    const adapter = sendgridAdapter({ apiKey: "SG.wrong-secret", fetch: sendgrid.fetch });

    const error = await adapter.deliver(email).catch((e: unknown) => e as Error);

    expect((error as Error).message).toBe(
      "SendGrid returned 401: The provided authorization grant is invalid, expired, or revoked",
    );
    expect((error as Error).message).not.toContain("SG.wrong-secret");
  });

  test("an EU subuser's key goes to SendGrid's EU API", async () => {
    const sendgrid = createFakeSendGrid();
    const urls: string[] = [];
    const adapter = sendgridAdapter({
      apiKey: "SG.test",
      baseUrl: "https://api.eu.sendgrid.com",
      fetch: async (input, init) => {
        urls.push(new Request(input, init).url);
        return sendgrid.fetch("https://api.sendgrid.com/v3/mail/send", init);
      },
    });

    await adapter.deliver(email);

    expect(urls).toEqual(["https://api.eu.sendgrid.com/v3/mail/send"]);
  });
});
