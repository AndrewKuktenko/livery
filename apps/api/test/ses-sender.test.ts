import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { MailError } from "../src/mail/mail.ts";
import { sesSender } from "../src/mail/ses.ts";

/**
 * Contract tests for the SES sender: Livery's own mail (magic links, invitations, test-address
 * confirmations) and test sends go out through it in production. A fake SES v2 endpoint is
 * injected through `fetch`: no network, no AWS credentials.
 */

interface ReceivedRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

/** A fake SES v2 `SendEmail` (`POST /v2/email/outbound-emails`), answering like SES. */
function createFakeSes(answer?: { status: number; type: string; message: string }) {
  const requests: ReceivedRequest[] = [];
  const app = new Hono();
  app.post("/v2/email/outbound-emails", async (c) => {
    requests.push({
      url: c.req.url,
      headers: Object.fromEntries(c.req.raw.headers.entries()),
      body: await c.req.json(),
    });
    if (answer) {
      return c.json({ message: answer.message }, answer.status as 400, {
        "x-amzn-ErrorType": `${answer.type}:http://internal.amazon.com/coral/com.amazon.ses/`,
      });
    }
    return c.json({ MessageId: "0102019a5f-test-message-000000" });
  });
  const fakeFetch: typeof fetch = async (input, init) => app.fetch(new Request(input, init));
  return { requests, fetch: fakeFetch };
}

const credentials = {
  accessKeyId: "AKIDEXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
};

describe("sesSender()", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-05T10:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("sends one email through SES v2 SendEmail, signed for the region, and returns its message ID", async () => {
    const ses = createFakeSes();
    const sender = sesSender({
      region: "eu-west-1",
      credentials,
      configurationSet: "livery-test-sends",
      fetch: ses.fetch,
    });

    const sent = await sender.send({
      from: "Livery test <test@test.liverymail.com>",
      to: "ada@example.com",
      subject: "[Test] Booking B-1042 is confirmed",
      html: "<p>Hi Ada</p>",
      text: "Hi Ada",
      tags: { kind: "test_send", workspace: "6f1c" },
    });

    expect(sent).toEqual({ messageId: "0102019a5f-test-message-000000" });
    expect(ses.requests).toHaveLength(1);
    const [request] = ses.requests as [ReceivedRequest];
    expect(request.url).toBe("https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails");
    expect(request.body).toEqual({
      FromEmailAddress: "Livery test <test@test.liverymail.com>",
      Destination: { ToAddresses: ["ada@example.com"] },
      Content: {
        Simple: {
          Subject: { Data: "[Test] Booking B-1042 is confirmed", Charset: "UTF-8" },
          Body: {
            Text: { Data: "Hi Ada", Charset: "UTF-8" },
            Html: { Data: "<p>Hi Ada</p>", Charset: "UTF-8" },
          },
        },
      },
      ConfigurationSetName: "livery-test-sends",
      EmailTags: [
        { Name: "kind", Value: "test_send" },
        { Name: "workspace", Value: "6f1c" },
      ],
    });
    expect(request.headers["content-type"]).toBe("application/json");
    expect(request.headers["x-amz-date"]).toBe("20261105T100000Z");
    expect(request.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261105\/eu-west-1\/ses\/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
  });

  test("sends a text-only email with no HTML part, tags or configuration set", async () => {
    const ses = createFakeSes();
    const sender = sesSender({ region: "us-east-1", credentials, fetch: ses.fetch });

    await sender.send({
      from: "Livery <no-reply@mail.liverymail.com>",
      to: "grace@example.com",
      subject: "Sign in to Livery",
      text: "Sign in: https://api.liverymail.com/x",
    });

    const [request] = ses.requests as [ReceivedRequest];
    expect(request.body).toEqual({
      FromEmailAddress: "Livery <no-reply@mail.liverymail.com>",
      Destination: { ToAddresses: ["grace@example.com"] },
      Content: {
        Simple: {
          Subject: { Data: "Sign in to Livery", Charset: "UTF-8" },
          Body: { Text: { Data: "Sign in: https://api.liverymail.com/x", Charset: "UTF-8" } },
        },
      },
    });
  });

  test("a reply-to address goes to SES's ReplyToAddresses", async () => {
    const ses = createFakeSes();
    const sender = sesSender({ region: "us-east-1", credentials, fetch: ses.fetch });

    await sender.send({
      from: '"Acme" <acme@mail.liverymail.com>',
      replyTo: "help@acme.example",
      to: "grace@example.com",
      subject: "Booking confirmed",
      text: "Hi Grace",
    });

    expect(ses.requests[0]?.body).toMatchObject({ ReplyToAddresses: ["help@acme.example"] });
  });

  test("signs the session token of temporary credentials", async () => {
    const ses = createFakeSes();
    const sender = sesSender({
      region: "eu-west-1",
      credentials: { ...credentials, sessionToken: "token-from-sts" },
      fetch: ses.fetch,
    });

    await sender.send({
      from: "a@test.liverymail.com",
      to: "b@example.com",
      subject: "s",
      text: "t",
    });

    const [request] = ses.requests as [ReceivedRequest];
    expect(request.headers["x-amz-security-token"]).toBe("token-from-sts");
    expect(request.headers.authorization).toContain(
      "SignedHeaders=content-type;host;x-amz-date;x-amz-security-token,",
    );
  });

  test("a refusal from SES throws a MailError with SES's error type and message", async () => {
    const ses = createFakeSes({
      status: 400,
      type: "MessageRejected",
      message: "Email address is not verified.",
    });
    const sender = sesSender({ region: "eu-west-1", credentials, fetch: ses.fetch });

    const sending = sender.send({ from: "a@x.test", to: "b@example.com", subject: "s", text: "t" });

    await expect(sending).rejects.toThrow(MailError);
    await expect(sending).rejects.toMatchObject({
      code: "MessageRejected",
      message: "SES refused the email (400 MessageRejected): Email address is not verified.",
    });
  });

  test("an accepted email whose answer isn't JSON was sent, with no message ID", async () => {
    const sender = sesSender({
      region: "eu-west-1",
      credentials,
      fetch: async () => new Response("<html>OK</html>", { status: 200 }),
    });

    await expect(
      sender.send({ from: "a@x.test", to: "b@example.com", subject: "s", text: "t" }),
    ).resolves.toEqual({ messageId: "" });
  });

  test("an unreachable SES throws a MailError", async () => {
    const sender = sesSender({
      region: "eu-west-1",
      credentials,
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });

    await expect(
      sender.send({ from: "a@x.test", to: "b@example.com", subject: "s", text: "t" }),
    ).rejects.toMatchObject({ name: "MailError", code: "unreachable" });
  });
});
