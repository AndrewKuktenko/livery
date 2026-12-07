import { createHash, createHmac } from "node:crypto";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { SesError, sesAdapter } from "@liverymail/send-ses";
import type { OutgoingEmail } from "liverymail";

interface ReceivedRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

interface FakeKey {
  secretAccessKey: string;
  /** Temporary credentials: SES refuses the key without this token. */
  sessionToken?: string;
}

const KEYS: Record<string, FakeKey> = {
  AKIDEXAMPLE: { secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" },
  ASIATEMPORARY: { secretAccessKey: "temporary-secret", sessionToken: "token-from-sts" },
  AKIDROTATED: { secretAccessKey: "rotated-secret" },
};

const credentials = {
  accessKeyId: "AKIDEXAMPLE",
  secretAccessKey: KEYS.AKIDEXAMPLE!.secretAccessKey,
};

/**
 * A fake SES v2 `SendEmail` (`POST /v2/email/outbound-emails`) on every region's endpoint,
 * injected through `fetch`: no network, no AWS credentials. It checks each request's Signature
 * Version 4 itself, from the AWS documentation (written here with node:crypto, not aws4fetch),
 * and refuses a bad one as SES does. `answer` makes it refuse every email with that error.
 */
function createFakeSes(answer?: { status: number; type: string; message: string }) {
  const requests: ReceivedRequest[] = [];
  const app = new Hono();
  app.post("/v2/email/outbound-emails", async (c) => {
    const body = await c.req.text();
    const headers = Object.fromEntries(c.req.raw.headers.entries());
    requests.push({ url: c.req.url, headers, body: JSON.parse(body) });
    const signatureProblem = verifySignature(new URL(c.req.url), headers, body);
    if (signatureProblem) {
      return c.json({ message: signatureProblem }, 403, {
        "x-amzn-ErrorType":
          "SignatureDoesNotMatch:http://internal.amazon.com/coral/com.amazon.coral.service/",
      });
    }
    if (answer) {
      return c.json({ message: answer.message }, answer.status as 400, {
        "x-amzn-ErrorType": `${answer.type}:http://internal.amazon.com/coral/com.amazonaws.sesv2/`,
      });
    }
    return c.json({
      MessageId: `0102019a5f-test-message-${String(requests.length).padStart(6, "0")}`,
    });
  });
  const fakeFetch: typeof fetch = async (input, init) => app.fetch(new Request(input, init));
  return { requests, fetch: fakeFetch };
}

const sha256 = (data: string) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) =>
  createHmac("sha256", key).update(data).digest();

/** Why SES would refuse this request's signature, or undefined when it is valid. */
function verifySignature(
  url: URL,
  headers: Record<string, string>,
  body: string,
): string | undefined {
  const match =
    /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/([^/]+)\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=([0-9a-f]{64})$/.exec(
      headers.authorization ?? "",
    );
  if (!match) return "Missing or malformed Authorization header";
  const [, accessKeyId, day, region, service, signedHeaders, signature] =
    match as unknown as string[];
  const key = KEYS[accessKeyId!];
  if (!key) return "The security token included in the request is invalid";
  if (key.sessionToken && headers["x-amz-security-token"] !== key.sessionToken) {
    return "The security token included in the request is invalid";
  }
  if (service !== "ses" || url.hostname !== `email.${region}.amazonaws.com`) {
    return "Credential should be scoped to the endpoint's region and service";
  }
  const amzDate = headers["x-amz-date"] ?? "";
  if (!amzDate.startsWith(day!)) return "Date in Credential scope does not match X-Amz-Date";
  const signedAt = Date.parse(
    amzDate.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, "$1-$2-$3T$4:$5:$6Z"),
  );
  if (!(Math.abs(Date.now() - signedAt) <= 5 * 60_000)) return "Signature expired";
  const names = signedHeaders!.split(";");
  for (const required of ["host", "x-amz-date", "content-type"]) {
    if (!names.includes(required)) return `${required} must be signed`;
  }
  if (key.sessionToken && !names.includes("x-amz-security-token")) {
    return "x-amz-security-token must be signed";
  }
  const value = (name: string) => (name === "host" ? url.host : (headers[name] ?? "").trim());
  const canonicalRequest = [
    "POST",
    url.pathname,
    url.search.slice(1),
    ...names.map((name) => `${name}:${value(name)}`),
    "",
    signedHeaders,
    sha256(body),
  ].join("\n");
  const scope = `${day}/${region}/${service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonicalRequest)].join("\n");
  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${key.secretAccessKey}`, day!), region!), service),
    "aws4_request",
  );
  const expected = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
  return expected === signature
    ? undefined
    : "The request signature we calculated does not match the signature you provided";
}

const email: OutgoingEmail = {
  from: { name: "Acme Bookings", address: "bookings@acme.example" },
  replyTo: { address: "help@acme.example" },
  to: ["ada@example.com", "grace@example.com"],
  subject: "Booking B-1042 is confirmed",
  html: "<p>Hi Ada</p>",
  text: "Hi Ada",
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-07T10:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("sesAdapter()", () => {
  test("sends the email through SES v2 SendEmail as Content.Simple, signed for the region", async () => {
    const ses = createFakeSes();
    const adapter = sesAdapter({ region: "eu-west-1", credentials, fetch: ses.fetch });

    const receipt = await adapter.deliver(email);

    expect(receipt).toEqual({ id: "0102019a5f-test-message-000001" });
    expect(ses.requests).toHaveLength(1);
    const [request] = ses.requests as [ReceivedRequest];
    expect(request.url).toBe("https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails");
    expect(request.body).toEqual({
      FromEmailAddress: '"Acme Bookings" <bookings@acme.example>',
      Destination: { ToAddresses: ["ada@example.com", "grace@example.com"] },
      ReplyToAddresses: ["help@acme.example"],
      Content: {
        Simple: {
          Subject: { Data: "Booking B-1042 is confirmed", Charset: "UTF-8" },
          Body: {
            Html: { Data: "<p>Hi Ada</p>", Charset: "UTF-8" },
            Text: { Data: "Hi Ada", Charset: "UTF-8" },
          },
        },
      },
    });
    expect(request.headers["content-type"]).toBe("application/json");
    expect(request.headers["x-amz-date"]).toBe("20261107T100000Z");
    expect(request.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261107\/eu-west-1\/ses\/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
  });

  test("sends a bare sender address and no reply-to or text when the email has none", async () => {
    const ses = createFakeSes();
    const adapter = sesAdapter({ region: "us-east-1", credentials, fetch: ses.fetch });

    await adapter.deliver({
      from: { address: "bookings@acme.example" },
      to: ["ada@example.com"],
      subject: "Hi",
      html: "<p>Hi</p>",
    });

    expect(ses.requests[0]?.url).toBe(
      "https://email.us-east-1.amazonaws.com/v2/email/outbound-emails",
    );
    expect(ses.requests[0]?.body).toEqual({
      FromEmailAddress: "bookings@acme.example",
      Destination: { ToAddresses: ["ada@example.com"] },
      Content: {
        Simple: {
          Subject: { Data: "Hi", Charset: "UTF-8" },
          Body: { Html: { Data: "<p>Hi</p>", Charset: "UTF-8" } },
        },
      },
    });
  });

  test("escapes quotes and backslashes in the sender name and folds line breaks", async () => {
    const ses = createFakeSes();
    const adapter = sesAdapter({ region: "eu-west-1", credentials, fetch: ses.fetch });

    await adapter.deliver({
      ...email,
      from: { name: 'Acme "Bookings" \\ Co\r\nBcc: x', address: "b@acme.example" },
    });

    expect(ses.requests[0]?.body).toMatchObject({
      FromEmailAddress: '"Acme \\"Bookings\\" \\\\ Co Bcc: x" <b@acme.example>',
    });
  });

  test("formats a reply-to with a name the way it formats the sender", async () => {
    const ses = createFakeSes();
    const adapter = sesAdapter({ region: "eu-west-1", credentials, fetch: ses.fetch });

    await adapter.deliver({ ...email, replyTo: { name: "Café", address: "help@acme.example" } });

    expect(ses.requests[0]?.body).toMatchObject({
      ReplyToAddresses: ["=?UTF-8?B?Q2Fmw6k=?= <help@acme.example>"],
    });
  });

  test("encodes a sender name with non-ASCII characters as MIME encoded-words, as SES requires", async () => {
    const ses = createFakeSes();
    const adapter = sesAdapter({ region: "eu-west-1", credentials, fetch: ses.fetch });
    const longName = "Hôtel Zürich Résidences & Spa, Réservations en ligne, Équipe d'accueil";

    await adapter.deliver({ ...email, from: { name: "Café", address: "cafe@acme.example" } });
    await adapter.deliver({ ...email, from: { name: longName, address: "hotel@acme.example" } });

    expect(ses.requests[0]?.body).toMatchObject({
      FromEmailAddress: "=?UTF-8?B?Q2Fmw6k=?= <cafe@acme.example>",
    });
    const [, second] = ses.requests as [ReceivedRequest, ReceivedRequest];
    const from = (second.body as { FromEmailAddress: string }).FromEmailAddress;
    const words = from.replace(/ <hotel@acme\.example>$/, "").split(" ");
    expect(words.length).toBeGreaterThan(1);
    // RFC 2047: an encoded-word is at most 75 characters, and each holds whole characters.
    for (const word of words) expect(word.length).toBeLessThanOrEqual(75);
    const decoded = words.map((word) => {
      const [, base64] = /^=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=$/.exec(word) ?? [];
      return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(base64!, "base64"));
    });
    expect(decoded.join("")).toBe(longName);
  });

  test("signs the session token of temporary credentials", async () => {
    const ses = createFakeSes();
    const adapter = sesAdapter({
      region: "eu-west-1",
      credentials: {
        accessKeyId: "ASIATEMPORARY",
        secretAccessKey: "temporary-secret",
        sessionToken: "token-from-sts",
      },
      fetch: ses.fetch,
    });

    expect(await adapter.deliver(email)).toEqual({ id: "0102019a5f-test-message-000001" });

    const [request] = ses.requests as [ReceivedRequest];
    expect(request.headers["x-amz-security-token"]).toBe("token-from-sts");
    expect(request.headers.authorization).toContain(
      "SignedHeaders=content-type;host;x-amz-date;x-amz-security-token,",
    );
  });

  test("asks a credential provider before each email, so rotated credentials are used", async () => {
    const ses = createFakeSes();
    const issued = [
      credentials,
      {
        accessKeyId: "ASIATEMPORARY",
        secretAccessKey: "temporary-secret",
        sessionToken: "token-from-sts",
      },
    ];
    let calls = 0;
    const adapter = sesAdapter({
      region: "eu-west-1",
      credentials: async () => issued[calls++]!,
      fetch: ses.fetch,
    });

    expect(await adapter.deliver(email)).toEqual({ id: "0102019a5f-test-message-000001" });
    expect(await adapter.deliver(email)).toEqual({ id: "0102019a5f-test-message-000002" });

    expect(calls).toBe(2);
    expect(ses.requests.map(({ headers }) => headers.authorization?.split("/")[0])).toEqual([
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE",
      "AWS4-HMAC-SHA256 Credential=ASIATEMPORARY",
    ]);
  });

  test("names the configuration set and tags every email for SES's sending events", async () => {
    const ses = createFakeSes();
    const adapter = sesAdapter({
      region: "eu-west-1",
      credentials,
      configurationSetName: "transactional",
      tags: { app: "acme-bookings", stream: "booking" },
      fetch: ses.fetch,
    });

    await adapter.deliver(email);

    expect(ses.requests[0]?.body).toMatchObject({
      ConfigurationSetName: "transactional",
      EmailTags: [
        { Name: "app", Value: "acme-bookings" },
        { Name: "stream", Value: "booking" },
      ],
    });
  });
});

/** An adapter whose fake SES refuses every email with this error. */
const refusing = (status: number, type: string, message: string) =>
  sesAdapter({
    region: "eu-west-1",
    credentials,
    fetch: createFakeSes({ status, type, message }).fetch,
  });

describe("when SES refuses, deliver() rejects with an SesError", () => {
  test("MessageRejected is rejected, with SES's type and message", async () => {
    const delivering = refusing(400, "MessageRejected", "Email address is not verified.").deliver(
      email,
    );

    await expect(delivering).rejects.toThrow(SesError);
    await expect(delivering).rejects.toMatchObject({
      name: "SesError",
      kind: "rejected",
      code: "MessageRejected",
      status: 400,
      message: "SES refused the email (400 MessageRejected): Email address is not verified.",
    });
  });

  test("throttling and 429s are retryable", async () => {
    await expect(
      refusing(400, "Throttling", "Maximum sending rate exceeded.").deliver(email),
    ).rejects.toMatchObject({ kind: "retryable", code: "Throttling", status: 400 });
    await expect(
      refusing(429, "TooManyRequestsException", "Too many requests.").deliver(email),
    ).rejects.toMatchObject({ kind: "retryable", code: "TooManyRequestsException", status: 429 });
  });

  test("SES's own failures (5xx) are retryable", async () => {
    await expect(
      refusing(500, "InternalFailure", "The request processing has failed.").deliver(email),
    ).rejects.toMatchObject({ kind: "retryable", code: "InternalFailure", status: 500 });
    await expect(
      refusing(503, "ServiceUnavailable", "Service is unavailable.").deliver(email),
    ).rejects.toMatchObject({ kind: "retryable", code: "ServiceUnavailable", status: 503 });
  });

  test("any other refusal failed", async () => {
    await expect(
      refusing(400, "SendingPausedException", "Sending is paused.").deliver(email),
    ).rejects.toMatchObject({ kind: "failed", code: "SendingPausedException", status: 400 });
    await expect(
      refusing(400, "MailFromDomainNotVerifiedException", "Not verified.").deliver(email),
    ).rejects.toMatchObject({ kind: "failed", code: "MailFromDomainNotVerifiedException" });

    const wrongSecret = sesAdapter({
      region: "eu-west-1",
      credentials: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "not-the-secret" },
      fetch: createFakeSes().fetch,
    });
    await expect(wrongSecret.deliver(email)).rejects.toMatchObject({
      kind: "failed",
      code: "SignatureDoesNotMatch",
      status: 403,
      message:
        "SES refused the email (403 SignatureDoesNotMatch): The request signature we calculated does not match the signature you provided",
    });
  });

  test("a gateway's 5xx that isn't SES's JSON is retryable", async () => {
    const adapter = sesAdapter({
      region: "eu-west-1",
      credentials,
      fetch: async () => new Response("<html>Bad Gateway</html>", { status: 502 }),
    });

    await expect(adapter.deliver(email)).rejects.toMatchObject({
      name: "SesError",
      kind: "retryable",
      code: "unknown",
      status: 502,
      message: "SES refused the email (502 unknown): <html>Bad Gateway</html>",
    });
  });

  test("an unreachable SES or a failing credential provider failed", async () => {
    const unreachable = sesAdapter({
      region: "eu-west-1",
      credentials,
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    const noCredentials = sesAdapter({
      region: "eu-west-1",
      credentials: async () => {
        throw new Error("No role to assume");
      },
      fetch: createFakeSes().fetch,
    });

    await expect(unreachable.deliver(email)).rejects.toMatchObject({
      name: "SesError",
      kind: "failed",
      code: "unreachable",
      message: "SES could not be reached: TypeError: fetch failed",
    });
    await expect(noCredentials.deliver(email)).rejects.toMatchObject({
      name: "SesError",
      kind: "failed",
      code: "credentials",
      message: "The SES credential provider failed: Error: No role to assume",
    });
  });
});
