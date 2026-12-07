import { describe, expect, test } from "vitest";
import { Hono } from "hono";
import { resendAdapter } from "@liverymail/send-resend";
import type { OutgoingEmail } from "liverymail";

interface ReceivedRequest {
  url: string;
  authorization: string | undefined;
  contentType: string | undefined;
  body: unknown;
}

/**
 * A fake Resend Send Email API (`POST /emails`), injected through `fetch`. No port, no network.
 * It accepts the key `re_test` and answers like Resend.
 */
function createFakeResend(options: { status?: number } = {}) {
  const requests: ReceivedRequest[] = [];
  const app = new Hono();
  app.post("/emails", async (c) => {
    requests.push({
      url: c.req.url,
      authorization: c.req.header("authorization"),
      contentType: c.req.header("content-type"),
      body: await c.req.json(),
    });
    if (c.req.header("authorization") !== "Bearer re_test") {
      return c.json(
        { statusCode: 401, message: "API key is invalid", name: "validation_error" },
        401,
      );
    }
    if (options.status) {
      return c.json(
        {
          statusCode: options.status,
          message: "The acme.example domain is not verified.",
          name: "validation_error",
        },
        options.status as 403,
      );
    }
    return c.json({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" });
  });
  const fakeFetch: typeof fetch = async (input, init) => app.fetch(new Request(input, init));
  return { requests, fetch: fakeFetch };
}

const email: OutgoingEmail = {
  from: { name: "Acme Bookings", address: "bookings@acme.example" },
  replyTo: { address: "help@acme.example" },
  to: ["ada@example.com", "Grace <grace@example.com>"],
  subject: "Booking B-1042 is confirmed",
  html: "<p>Hi Ada</p>",
  text: "Hi Ada",
};

describe("resendAdapter()", () => {
  test("posts the email to Resend's Send Email API as JSON with the API key", async () => {
    const resend = createFakeResend();
    const adapter = resendAdapter({ apiKey: "re_test", fetch: resend.fetch });

    const receipt = await adapter.deliver(email);

    expect(receipt).toEqual({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" });
    expect(resend.requests).toHaveLength(1);
    const [request] = resend.requests as [ReceivedRequest];
    expect(request.url).toBe("https://api.resend.com/emails");
    expect(request.contentType).toBe("application/json");
    expect(request.body).toEqual({
      from: '"Acme Bookings" <bookings@acme.example>',
      to: ["ada@example.com", "Grace <grace@example.com>"],
      reply_to: "help@acme.example",
      subject: "Booking B-1042 is confirmed",
      html: "<p>Hi Ada</p>",
      text: "Hi Ada",
    });
  });

  test("sends a bare sender address and no reply-to or text when the email has none", async () => {
    const resend = createFakeResend();
    const adapter = resendAdapter({ apiKey: "re_test", fetch: resend.fetch });

    await adapter.deliver({
      from: { address: "bookings@acme.example" },
      to: ["ada@example.com"],
      subject: "Hi",
      html: "<p>Hi</p>",
    });

    expect(resend.requests[0]?.body).toEqual({
      from: "bookings@acme.example",
      to: ["ada@example.com"],
      subject: "Hi",
      html: "<p>Hi</p>",
    });
  });

  test("a sender name can't add a header: line breaks fold, quotes are escaped", async () => {
    const resend = createFakeResend();
    const adapter = resendAdapter({ apiKey: "re_test", fetch: resend.fetch });

    await adapter.deliver({
      ...email,
      from: { name: 'Acme "Bookings"\r\nBcc: x@evil.example', address: "bookings@acme.example" },
    });

    expect((resend.requests[0]!.body as { from: string }).from).toBe(
      '"Acme \\"Bookings\\" Bcc: x@evil.example" <bookings@acme.example>',
    );
  });

  test("rejects with Resend's own message when it refuses the email", async () => {
    const resend = createFakeResend({ status: 403 });
    const adapter = resendAdapter({ apiKey: "re_test", fetch: resend.fetch });

    await expect(adapter.deliver(email)).rejects.toThrow(
      "Resend returned 403: The acme.example domain is not verified.",
    );
  });

  test("rejects with 401 for a wrong key, never repeating the key", async () => {
    const resend = createFakeResend();
    const adapter = resendAdapter({ apiKey: "re_wrong_secret", fetch: resend.fetch });

    const error = await adapter.deliver(email).catch((e: unknown) => e as Error);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("Resend returned 401: API key is invalid");
    expect((error as Error).message).not.toContain("re_wrong_secret");
  });

  test("an accepted email whose answer isn't JSON is delivered, with no ID", async () => {
    const adapter = resendAdapter({
      apiKey: "re_test",
      fetch: async () => new Response("OK", { status: 200 }),
    });

    await expect(adapter.deliver(email)).resolves.toEqual({});
  });

  test("a base URL replaces Resend's, for a proxy", async () => {
    const resend = createFakeResend();
    const adapter = resendAdapter({
      apiKey: "re_test",
      baseUrl: "https://resend-proxy.acme.example",
      fetch: async (input, init) => {
        expect(new Request(input, init).url).toBe("https://resend-proxy.acme.example/emails");
        return resend.fetch("https://api.resend.com/emails", init);
      },
    });

    expect(await adapter.deliver(email)).toEqual({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" });
  });
});
