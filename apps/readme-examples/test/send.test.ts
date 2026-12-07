/**
 * Runs the examples in packages/send-smtp/README.md, packages/send-mailgun/README.md,
 * packages/send-ses/README.md, packages/send-resend/README.md and
 * packages/send-sendgrid/README.md (src/send/): each adapter delivers what the SDK rendered from the published Workspace, to a
 * local SMTP server or a fake provider API behind `fetch`. As in sdk.test.ts, the SDK's built-in
 * keys are the dev API's.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { publishBookingWorkspace, startLocalLivery, type LocalLivery } from "./local-livery.ts";
import { startSmtpServer, type LocalSmtpServer } from "./smtp-server.ts";

const trusted = vi.hoisted((): Record<string, string> => ({}));
vi.mock("../../../packages/sdk/src/verify.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  LIVERY_PUBLIC_KEYS: trusted,
}));

const data = { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 };

/** What a fake provider API received: the URL, the headers and the body. */
const received: { url: string; headers: Headers; body: string | FormData }[] = [];
let providerStatus = 200;
/** The SES error type the fake SES answers with, alongside a non-200 `providerStatus`. */
let sesErrorType = "MessageRejected";

const providers = {
  "https://api.mailgun.net": mailgun,
  "https://api.eu.mailgun.net": mailgun,
  async "https://email.eu-west-1.amazonaws.com"(request: Request) {
    received.push({ url: request.url, headers: request.headers, body: await request.text() });
    if (providerStatus !== 200) {
      return Response.json(
        { message: "Email address is not verified." },
        { status: providerStatus, headers: { "x-amzn-ErrorType": `${sesErrorType}:` } },
      );
    }
    return Response.json({ MessageId: "0102019a5f-readme-000001" });
  },
  async "https://api.resend.com"(request: Request) {
    received.push({ url: request.url, headers: request.headers, body: await request.text() });
    return Response.json({ id: "re-readme-0001" }, { status: providerStatus });
  },
  "https://api.sendgrid.com": sendgrid,
  "https://api.eu.sendgrid.com": sendgrid,
  async "https://api.postmarkapp.com"(request: Request) {
    received.push({ url: request.url, headers: request.headers, body: await request.text() });
    return Response.json(
      { MessageID: "b7bc2f4a-e38e-4336-af7d-e6c392c2f817" },
      { status: providerStatus },
    );
  },
};

async function sendgrid(request: Request) {
  received.push({ url: request.url, headers: request.headers, body: await request.text() });
  return new Response(null, {
    status: providerStatus === 200 ? 202 : providerStatus,
    headers: { "x-message-id": "sg-readme-0001" },
  });
}

async function mailgun(request: Request) {
  received.push({ url: request.url, headers: request.headers, body: await request.formData() });
  return Response.json(
    { id: "<20271105.1@mg.example.com>", message: "Queued. Thank you." },
    { status: providerStatus },
  );
}

let local: LocalLivery;
let smtp: LocalSmtpServer;
let cacheRoot: string;
const closers: { close(): void }[] = [];

beforeAll(async () => {
  local = await startLocalLivery();
  await publishBookingWorkspace(local);
  Object.assign(trusted, local.api.publicKeys);
  smtp = await startSmtpServer(["grace@example.com"]);
  vi.stubGlobal("fetch", local.fetch(providers));
  vi.stubEnv("LIVERY_SEND_KEY", local.api.dev.sdkKey);
  vi.stubEnv("SMTP_URL", smtp.url);
  vi.stubEnv("MAILGUN_API_KEY", "key-test");
  vi.stubEnv("AWS_ACCESS_KEY_ID", "AKIDREADME");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "readme-secret");
  vi.stubEnv("AWS_SESSION_TOKEN", "readme-session-token");
  vi.stubEnv("POSTMARK_SERVER_TOKEN", "server-token-test");
  vi.stubEnv("RESEND_API_KEY", "re_readme");
  vi.stubEnv("SENDGRID_API_KEY", "SG.readme");
  // The examples' default disk cache lives in the OS temp directory: keep this run's apart.
  cacheRoot = await mkdtemp(join(tmpdir(), "livery-readme-"));
  vi.stubEnv("TMPDIR", cacheRoot);
});

afterAll(async () => {
  local.goOffline();
  for (const livery of closers) livery.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await smtp.close();
  await local.close();
  await rm(cacheRoot, { recursive: true, force: true });
});

describe("the @liverymail/send-smtp README", () => {
  test("a partly refused send succeeds, and the receipt lists the refused recipients", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { livery, rejectedExample } = await import("../src/send/smtp.ts");
    closers.push(livery);

    const result = await rejectedExample();

    expect(result).toMatchObject({
      ok: true,
      delivery: { id: expect.any(String), rejected: ["grace@example.com"] },
    });
    expect(warn).toHaveBeenCalledWith("SMTP refused", ["grace@example.com"]);
    warn.mockRestore();
    expect(smtp.received.map(({ to }) => to)).toEqual([["ada@example.com"]]);
    // Every recipient refused: a deliver failure.
    const refused = await livery.send({
      template: "booking.confirmed",
      data,
      to: "grace@example.com",
    });
    expect(refused).toMatchObject({ ok: false, stage: "deliver" });
  });

  test("Nodemailer's options work in place of a URL", async () => {
    const { adapter } = await import("../src/send/smtp-options.ts");
    expect(typeof adapter.deliver).toBe("function");
  });
});

describe("the @liverymail/send-mailgun README", () => {
  test("sends through Mailgun's Messages API for the domain, in the US region by default", async () => {
    const { livery } = await import("../src/send/mailgun.ts");
    closers.push(livery);
    received.length = 0;

    const result = await livery.send({
      template: "booking.confirmed",
      data,
      to: "ada@example.com",
    });

    expect(result).toEqual({
      ok: true,
      version: 1,
      delivery: { id: "<20271105.1@mg.example.com>" },
    });
    const [request] = received;
    expect(request?.url).toBe("https://api.mailgun.net/v3/mg.example.com/messages");
    expect(request?.headers.get("authorization")).toBe(`Basic ${btoa("api:key-test")}`);
    const form = request?.body as FormData;
    expect(form.get("from")).toBe('"Roomwick" <bookings@roomwick.example>');
    expect(form.get("to")).toBe("ada@example.com");
    expect(form.get("subject")).toBe("Booking B-1042 is confirmed");
  });

  test("a domain in the EU region goes to Mailgun's EU API", async () => {
    const { euAdapter } = await import("../src/send/mailgun.ts");
    received.length = 0;

    await euAdapter.deliver({
      from: { address: "bookings@roomwick.example" },
      to: ["ada@example.com"],
      subject: "Hi",
      html: "<p>Hi</p>",
    });

    expect(received[0]?.url).toBe("https://api.eu.mailgun.net/v3/mg.example.eu/messages");

    providerStatus = 401;
    try {
      await expect(
        euAdapter.deliver({
          from: { address: "a@x.example" },
          to: ["b@x.example"],
          subject: "",
          html: "",
        }),
      ).rejects.toThrow("Mailgun returned 401: ");
    } finally {
      providerStatus = 200;
    }
  });
});

describe("the @liverymail/send-ses README", () => {
  test("sends through SES v2 SendEmail in the region, signed, with the configuration set", async () => {
    const { livery } = await import("../src/send/ses.ts");
    closers.push(livery);
    received.length = 0;

    const result = await livery.send({
      template: "booking.confirmed",
      data,
      to: "ada@example.com",
    });

    expect(result).toEqual({ ok: true, version: 1, delivery: { id: "0102019a5f-readme-000001" } });
    const [request] = received;
    expect(request?.url).toBe("https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails");
    expect(request?.headers.get("authorization")).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDREADME\/\d{8}\/eu-west-1\/ses\/aws4_request, /,
    );
    expect(JSON.parse(request?.body as string)).toMatchObject({
      FromEmailAddress: '"Roomwick" <bookings@roomwick.example>',
      Destination: { ToAddresses: ["ada@example.com"] },
      Content: { Simple: { Subject: { Data: "Booking B-1042 is confirmed" } } },
      ConfigurationSetName: "transactional",
    });
  });

  test("a credential provider's temporary credentials sign the email, with the tags", async () => {
    const { roleAdapter } = await import("../src/send/ses.ts");
    received.length = 0;

    await roleAdapter.deliver({
      from: { address: "bookings@roomwick.example" },
      to: ["ada@example.com"],
      subject: "Hi",
      html: "<p>Hi</p>",
    });

    expect(received[0]?.headers.get("x-amz-security-token")).toBe("readme-session-token");
    expect(JSON.parse(received[0]?.body as string)).toMatchObject({
      EmailTags: [{ Name: "app", Value: "roomwick" }],
    });
  });

  test("a throttled send is retried later, and a rejected one is logged", async () => {
    const { sendConfirmation } = await import("../src/send/ses.ts");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const retryLater = vi.fn<() => void>();
    try {
      providerStatus = 429;
      sesErrorType = "TooManyRequestsException";
      const throttled = await sendConfirmation("ada@example.com", retryLater);
      expect(throttled).toMatchObject({
        ok: false,
        stage: "deliver",
        error: { kind: "retryable" },
      });
      expect(retryLater).toHaveBeenCalledOnce();

      providerStatus = 400;
      sesErrorType = "MessageRejected";
      const rejected = await sendConfirmation("ada@example.com", retryLater);
      expect(rejected).toMatchObject({ ok: false, error: { kind: "rejected" } });
      expect(retryLater).toHaveBeenCalledOnce();
      expect(error).toHaveBeenCalledWith(
        "MessageRejected",
        "SES refused the email (400 MessageRejected): Email address is not verified.",
      );
    } finally {
      providerStatus = 200;
      error.mockRestore();
    }
  });
});

describe("the @liverymail/send-resend README", () => {
  test("sends through Resend's Send Email API with the API key", async () => {
    const { livery } = await import("../src/send/resend.ts");
    closers.push(livery);
    received.length = 0;

    const result = await livery.send({
      template: "booking.confirmed",
      data,
      to: "ada@example.com",
    });

    expect(result).toEqual({ ok: true, version: 1, delivery: { id: "re-readme-0001" } });
    const [request] = received;
    expect(request?.url).toBe("https://api.resend.com/emails");
    expect(request?.headers.get("authorization")).toBe("Bearer re_readme");
    expect(JSON.parse(request?.body as string)).toMatchObject({
      from: '"Roomwick" <bookings@roomwick.example>',
      to: ["ada@example.com"],
      subject: "Booking B-1042 is confirmed",
    });
  });
});

describe("the @liverymail/send-sendgrid README", () => {
  test("sends through SendGrid's Mail Send API, and an EU key goes to the EU API", async () => {
    const { livery, euAdapter } = await import("../src/send/sendgrid.ts");
    closers.push(livery);
    received.length = 0;

    const result = await livery.send({
      template: "booking.confirmed",
      data,
      to: "ada@example.com",
    });

    expect(result).toEqual({ ok: true, version: 1, delivery: { id: "sg-readme-0001" } });
    const [request] = received;
    expect(request?.url).toBe("https://api.sendgrid.com/v3/mail/send");
    expect(request?.headers.get("authorization")).toBe("Bearer SG.readme");
    expect(JSON.parse(request?.body as string)).toMatchObject({
      personalizations: [{ to: [{ email: "ada@example.com" }] }],
      from: { email: "bookings@roomwick.example", name: "Roomwick" },
      subject: "Booking B-1042 is confirmed",
    });

    await euAdapter.deliver({
      from: { address: "bookings@roomwick.example" },
      to: ["ada@example.com"],
      subject: "Hi",
      html: "<p>Hi</p>",
    });
    expect(received[1]?.url).toBe("https://api.eu.sendgrid.com/v3/mail/send");
  });
});

describe("writing your own adapter", () => {
  test("the Postmark adapter delivers what send() rendered, and a refusal is a deliver failure", async () => {
    const { postmarkAdapter } = await import("../src/send/postmark.ts");
    const livery = createLivery({ apiKey: local.api.dev.sdkKey, adapter: postmarkAdapter });
    closers.push(livery);
    received.length = 0;

    const sent = await livery.send({ template: "booking.confirmed", data, to: "ada@example.com" });

    expect(sent).toMatchObject({
      ok: true,
      delivery: { id: "b7bc2f4a-e38e-4336-af7d-e6c392c2f817" },
    });
    expect(received[0]?.headers.get("x-postmark-server-token")).toBe("server-token-test");
    expect(JSON.parse(received[0]?.body as string)).toMatchObject({
      From: '"Roomwick" <bookings@roomwick.example>',
      To: "ada@example.com",
      ReplyTo: "help@roomwick.example",
      Subject: "Booking B-1042 is confirmed",
      TextBody:
        "Hi Ada, see you on May 12, 2027 for 3 nights.\n\nRoomwick · Questions? Just reply to this email.",
    });

    providerStatus = 422;
    try {
      const refused = await livery.send({
        template: "booking.confirmed",
        data,
        to: "ada@example.com",
      });
      expect(refused).toMatchObject({ ok: false, stage: "deliver" });
      expect(refused.ok || refused.error.message).toBe("Postmark answered 422");
    } finally {
      providerStatus = 200;
    }
  });
});
