import { simpleParser, type ParsedMail } from "mailparser";
import type { AddressInfo } from "node:net";
import { SMTPServer } from "smtp-server";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApi, testEmail, type TestApi, type WorkspaceSession } from "./harness.ts";
import { json, publishBooking } from "./sending-fixtures.ts";

/**
 * Provider connections (docs/adr/0051): `POST /v1/send` through the customer's own provider,
 * each against a fake one (the providers' HTTP APIs behind the harness's `fetch`, and a real
 * SMTP server on this machine), the way the adapters' contract tests run.
 */

const booking = {
  email: "booking.confirmed",
  to: "ada@example.com",
  data: { firstName: "Ada", reference: "B-1042" },
};

async function useProvider(workspace: WorkspaceSession, connection: object) {
  expect(await json(workspace.owner.put("/v1/sending/connection", connection))).toMatchObject({
    status: 200,
  });
  expect((await workspace.owner.patch("/v1/sending", { method: "provider" })).status).toBe(200);
}

/** A local SMTP server that takes STARTTLS (with its own self-signed certificate) and a login. */
async function startSmtp() {
  const received: { to: string[]; user: string | undefined; mail: ParsedMail }[] = [];
  const server = new SMTPServer({
    logger: false,
    onAuth(auth, _session, callback) {
      if (auth.username === "livery" && auth.password === "smtp-secret-9876") {
        callback(null, { user: auth.username });
      } else {
        callback(new Error("Invalid username or password"));
      }
    },
    onData(stream, session, callback) {
      simpleParser(stream).then(
        (mail) => {
          received.push({
            to: session.envelope.rcptTo.map((r) => r.address),
            user: session.user as string | undefined,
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
  return { port, received, close: () => new Promise<void>((r) => server.close(() => r())) };
}

describe("sending through a Provider connection", () => {
  let api: TestApi;
  let smtp: Awaited<ReturnType<typeof startSmtp>>;
  beforeAll(async () => {
    api = await createTestApi();
    smtp = await startSmtp();
  });
  afterAll(async () => {
    await smtp.close();
    await api.close();
  });

  test("Resend: the Theme's sender, with the connection's API key", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    await useProvider(workspace, { provider: "resend", apiKey: "re_live_secret_1234" });
    api.providerRequests.length = 0;

    const sent = await json(workspace.withKey(await workspace.sdkKey()).post("/v1/send", booking));

    expect(sent).toMatchObject({
      status: 200,
      body: { status: "sent", messageId: "re-test-0001" },
    });
    expect(api.providerRequests).toHaveLength(1);
    const [request] = api.providerRequests;
    expect(request?.url).toBe("https://api.resend.com/emails");
    expect(request?.headers.authorization).toBe("Bearer re_live_secret_1234");
    expect(JSON.parse(request!.body)).toMatchObject({
      from: '"Acme Bookings" <bookings@acme.example>',
      to: ["ada@example.com"],
      reply_to: "help@acme.example",
      subject: "Booking B-1042 is confirmed",
    });
    const log = await json(workspace.owner.get("/v1/sent"));
    expect(log.body.emails[0]).toMatchObject({
      status: "sent",
      method: "provider",
      provider: "resend",
      messageId: "re-test-0001",
    });
  });

  test("SendGrid, Mailgun and SES each deliver through their own API", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    const send = workspace.withKey(await workspace.sdkKey());

    await useProvider(workspace, { provider: "sendgrid", region: "eu", apiKey: "SG.secret-abcd" });
    api.providerRequests.length = 0;
    expect(await json(send.post("/v1/send", booking))).toMatchObject({
      body: { messageId: "sg-test-0001" },
    });
    expect(api.providerRequests[0]?.url).toBe("https://api.eu.sendgrid.com/v3/mail/send");
    expect(api.providerRequests[0]?.headers.authorization).toBe("Bearer SG.secret-abcd");

    await useProvider(workspace, {
      provider: "mailgun",
      domain: "mg.acme.example",
      apiKey: "key-secret-mg01",
    });
    api.providerRequests.length = 0;
    expect(await json(send.post("/v1/send", booking))).toMatchObject({
      body: { messageId: "<20261108.1@mg.acme.example>" },
    });
    expect(api.providerRequests[0]?.url).toBe(
      "https://api.mailgun.net/v3/mg.acme.example/messages",
    );
    expect(api.providerRequests[0]?.headers.authorization).toBe(
      `Basic ${btoa("api:key-secret-mg01")}`,
    );

    await useProvider(workspace, {
      provider: "ses",
      region: "eu-west-1",
      accessKeyId: "AKIDACME",
      secretAccessKey: "ses-secret-wxyz",
    });
    api.providerRequests.length = 0;
    expect(await json(send.post("/v1/send", booking))).toMatchObject({
      body: { messageId: "ses-test-0001" },
    });
    expect(api.providerRequests[0]?.url).toBe(
      "https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails",
    );
    expect(api.providerRequests[0]?.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDACME\/\d{8}\/eu-west-1\/ses\/aws4_request, /,
    );
  });

  test("SMTP: over STARTTLS, logged in, to a real SMTP server", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    await useProvider(workspace, {
      provider: "smtp",
      host: "127.0.0.1",
      port: smtp.port,
      security: "starttls",
      username: "livery",
      password: "smtp-secret-9876",
    });

    const sent = await json(workspace.withKey(await workspace.sdkKey()).post("/v1/send", booking));

    expect(sent).toMatchObject({ status: 200, body: { status: "sent" } });
    const delivered = smtp.received.at(-1);
    expect(delivered?.to).toEqual(["ada@example.com"]);
    expect(delivered?.user).toBe("livery");
    expect(delivered?.mail.subject).toBe("Booking B-1042 is confirmed");
    expect(delivered?.mail.from?.text).toBe('"Acme Bookings" <bookings@acme.example>');
  });

  test("a provider's refusal is a failed send, with its reason in the Sent log", async () => {
    const refusing = await createTestApi({
      providers: () =>
        Response.json(
          { statusCode: 403, message: "The acme.example domain is not verified." },
          { status: 403 },
        ),
    });
    try {
      const workspace = await refusing.createWorkspace("Acme");
      await publishBooking(workspace);
      await useProvider(workspace, { provider: "resend", apiKey: "re_live_secret_1234" });

      const sent = await json(
        workspace.withKey(await workspace.sdkKey()).post("/v1/send", booking),
      );

      expect(sent).toMatchObject({
        status: 502,
        body: {
          error: {
            code: "delivery_failed",
            message: "Resend returned 403: The acme.example domain is not verified.",
            sentId: expect.any(String),
          },
        },
      });
      const row = await json(workspace.owner.get(`/v1/sent/${sent.body.error.sentId}`));
      expect(row.body).toMatchObject({
        status: "failed",
        code: "delivery_failed",
        reason: "Resend returned 403: The acme.example domain is not verified.",
      });
    } finally {
      await refusing.close();
    }
  });

  test("with no connection anywhere, a provider send is refused and logged", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    expect((await workspace.owner.patch("/v1/sending", { method: "provider" })).status).toBe(200);

    const sent = await json(workspace.withKey(await workspace.sdkKey()).post("/v1/send", booking));

    expect(sent).toMatchObject({
      status: 409,
      body: { error: { code: "no_provider_connection" } },
    });
    const log = await json(workspace.owner.get("/v1/sent"));
    expect(log.body.emails[0]).toMatchObject({ status: "refused", code: "no_provider_connection" });
  });

  test("a provider sends only from the Theme's sender address", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace, false);
    await useProvider(workspace, { provider: "resend", apiKey: "re_live_secret_1234" });

    expect(
      await json(workspace.withKey(await workspace.sdkKey()).post("/v1/send", booking)),
    ).toMatchObject({ status: 422, body: { error: { code: "no_sender_address" } } });
  });

  test("the Account's connection serves every Workspace without its own; a Workspace's wins", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    const account = workspace.owner.in("");
    expect(
      (
        await account.put(`/v1/accounts/${workspace.accountId}/sending/connection`, {
          provider: "sendgrid",
          apiKey: "SG.account-key-0001",
        })
      ).status,
    ).toBe(200);
    expect(
      await json(
        account.patch(`/v1/accounts/${workspace.accountId}/sending`, { method: "provider" }),
      ),
    ).toMatchObject({
      status: 200,
      body: { method: "provider", connection: { provider: "sendgrid" } },
    });
    const send = workspace.withKey(await workspace.sdkKey());

    api.providerRequests.length = 0;
    expect((await send.post("/v1/send", booking)).status).toBe(200);
    expect(api.providerRequests[0]?.headers.authorization).toBe("Bearer SG.account-key-0001");
    const { accounts } = (await json(account.get("/v1/accounts"))).body as {
      accounts: { accountId: string; name: string }[];
    };
    expect((await json(workspace.owner.get("/v1/sending"))).body).toMatchObject({
      method: "provider",
      override: null,
      accountMethod: "provider",
      // What "Same as …" names: the Account the Workspace follows.
      accountName: accounts.find((a) => a.accountId === workspace.accountId)!.name,
      connection: null,
      accountConnection: { provider: "sendgrid", scope: "account", secretEnding: "0001" },
    });

    expect(
      (
        await workspace.owner.put("/v1/sending/connection", {
          provider: "resend",
          apiKey: "re_own_9999",
        })
      ).status,
    ).toBe(200);
    api.providerRequests.length = 0;
    expect((await send.post("/v1/send", booking)).status).toBe(200);
    expect(api.providerRequests[0]?.url).toBe("https://api.resend.com/emails");

    // Another Workspace of the Account sees the Account's connection, never this one's.
    const sibling = await workspace.owner.post("/v1/workspaces", { name: "Sibling" });
    const { workspaceId } = (await sibling.json()) as { workspaceId: string };
    expect((await json(workspace.owner.in(workspaceId).get("/v1/sending"))).body).toMatchObject({
      connection: null,
      accountConnection: { provider: "sendgrid" },
    });
  });

  test("an SMTP host on a private network or this machine is refused in production", async () => {
    const guarded = await createTestApi({ allowPrivateHosts: false });
    try {
      const workspace = await guarded.createWorkspace("Acme");
      await publishBooking(workspace);
      await useProvider(workspace, {
        provider: "smtp",
        host: "169.254.169.254",
        port: 587,
        username: "x",
        password: "smtp-secret-9876",
      });

      expect(
        await json(workspace.withKey(await workspace.sdkKey()).post("/v1/send", booking)),
      ).toMatchObject({ status: 422, body: { error: { code: "smtp_host_not_allowed" } } });

      // An IPv4 address written as IPv6 is the same machine, so it's refused too. So is every
      // range the link check refuses (public-fetch.ts): the benchmarking and IETF ranges, and the
      // NAT64 and 6to4 forms that reach an IPv4 address such as the metadata service's.
      for (const host of [
        "::ffff:a9fe:a9fe",
        "[::ffff:7f00:1]",
        "0:0:0:0:0:ffff:7f00:1",
        "198.18.0.1",
        "192.0.0.8",
        "64:ff9b::a9fe:a9fe",
        "2002:a9fe:a9fe::1",
      ]) {
        await useProvider(workspace, {
          provider: "smtp",
          host,
          port: 587,
          username: "x",
          password: "smtp-secret-9876",
        });
        const sent = await json(
          workspace.withKey(await workspace.sdkKey()).post("/v1/send", booking),
        );
        expect({ host, ...sent }).toMatchObject({
          host,
          status: 422,
          body: { error: { code: "smtp_host_not_allowed" } },
        });
      }
    } finally {
      await guarded.close();
    }
  });
});

describe("App mode", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("the app sends: POST /v1/send answers 409 sending_off, and nothing is logged", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    expect((await workspace.owner.patch("/v1/sending", { method: "app" })).status).toBe(200);
    const before = api.builtinSends.length;

    expect(
      await json(workspace.withKey(await workspace.sdkKey()).post("/v1/send", booking)),
    ).toMatchObject({ status: 409, body: { error: { code: "sending_off" } } });
    expect(api.builtinSends.length).toBe(before);
    expect((await json(workspace.owner.get("/v1/sent"))).body.emails).toEqual([]);
  });

  test("an Account in App mode turns sending off for its Workspaces, until one overrides it", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    const account = workspace.owner.in("");
    await account.patch(`/v1/accounts/${workspace.accountId}/sending`, { method: "app" });
    const send = workspace.withKey(await workspace.sdkKey());

    expect((await send.post("/v1/send", booking)).status).toBe(409);
    expect(await json(workspace.owner.patch("/v1/sending", { method: "builtin" }))).toMatchObject({
      body: { method: "builtin", override: "builtin", accountMethod: "app" },
    });
    expect((await send.post("/v1/send", booking)).status).toBe(200);
  });
});

describe("Provider connection secrets", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("never leave the API: only their last 4 characters, in no response, list or audit entry", async () => {
    const workspace = await api.createWorkspace("Acme");
    const secret = "re_live_secret_VERYSECRET_7a3f";

    const saved = await workspace.owner.put("/v1/sending/connection", {
      provider: "resend",
      apiKey: secret,
    });
    const savedText = await saved.text();
    expect(saved.status).toBe(200);
    expect(JSON.parse(savedText)).toMatchObject({
      connection: { provider: "resend", scope: "workspace", secretEnding: "7a3f", settings: {} },
    });

    const audit = await (await workspace.owner.get("/v1/audit")).text();
    // The write is in the audit log, without its secret.
    expect(audit).toContain("/v1/sending/connection");
    const texts = [
      savedText,
      audit,
      await (await workspace.owner.get("/v1/sending")).text(),
      await (await workspace.owner.get("/openapi.json")).text(),
    ];
    for (const text of texts) {
      expect(text).not.toContain(secret);
      expect(text).not.toContain("VERYSECRET");
    }
  });

  test("a change without the secret keeps the stored one; another provider needs its own", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    await useProvider(workspace, { provider: "sendgrid", apiKey: "SG.first-key-1111" });

    expect(
      await json(
        workspace.owner.put("/v1/sending/connection", { provider: "sendgrid", region: "eu" }),
      ),
    ).toMatchObject({
      status: 200,
      body: { connection: { settings: { region: "eu" }, secretEnding: "1111" } },
    });
    api.providerRequests.length = 0;
    await workspace.withKey(await workspace.sdkKey()).post("/v1/send", booking);
    expect(api.providerRequests[0]?.headers.authorization).toBe("Bearer SG.first-key-1111");

    expect(
      await json(workspace.owner.put("/v1/sending/connection", { provider: "resend" })),
    ).toMatchObject({ status: 400, body: { error: { code: "secret_required" } } });
  });

  test("only Managers, signed in, see or change a Workspace's sending", async () => {
    const workspace = await api.createWorkspace("Acme");
    const editor = await workspace.addMember("editor");
    const manager = await workspace.addMember("manager");
    const connection = { provider: "resend", apiKey: "re_live_secret_1234" };

    expect((await editor.get("/v1/sending")).status).toBe(403);
    expect((await editor.put("/v1/sending/connection", connection)).status).toBe(403);
    expect((await manager.put("/v1/sending/connection", connection)).status).toBe(200);
    // A developer key, even a Manager's, can't store secrets or test them.
    const key = await manager.createKey("developer");
    expect((await workspace.withKey(key).put("/v1/sending/connection", connection)).status).toBe(
      403,
    );
    // A send key reaches none of it.
    const send = workspace.withKey(await workspace.sdkKey());
    expect((await send.get("/v1/sending")).status).toBe(403);
    expect((await send.get("/v1/sent")).status).toBe(403);
  });

  test("without LIVERY_SECRETS_KEY a connection can't be stored", async () => {
    const keyless = await createTestApi({ secretsKeyring: null });
    try {
      const workspace = await keyless.createWorkspace("Acme");
      expect(
        await json(
          workspace.owner.put("/v1/sending/connection", {
            provider: "resend",
            apiKey: "re_x_1234",
          }),
        ),
      ).toMatchObject({ status: 503, body: { error: { code: "secrets_unavailable" } } });
    } finally {
      await keyless.close();
    }
  });
});

describe("Test connection", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("sends through the provider to the signed-in person's own address, from the sender address", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    await workspace.owner.put("/v1/sending/connection", {
      provider: "resend",
      apiKey: "re_live_secret_1234",
    });
    api.providerRequests.length = 0;

    const tested = await json(workspace.owner.post("/v1/sending/connection/test", {}));

    expect(tested).toEqual({
      status: 200,
      body: { to: workspace.owner.email, messageId: "re-test-0001" },
    });
    expect(JSON.parse(api.providerRequests[0]!.body)).toMatchObject({
      from: '"Livery" <bookings@acme.example>',
      to: [workspace.owner.email],
    });
    // Not a send: it isn't in the Sent log.
    expect((await json(workspace.owner.get("/v1/sent"))).body.emails).toEqual([]);
  });

  test("an Account's connection is tested from the address given, to the person testing it", async () => {
    const workspace = await api.createWorkspace("Acme");
    const account = workspace.owner.in("");
    await account.put(`/v1/accounts/${workspace.accountId}/sending/connection`, {
      provider: "sendgrid",
      apiKey: "SG.account-key-0001",
    });
    api.providerRequests.length = 0;

    const tested = await json(
      account.post(`/v1/accounts/${workspace.accountId}/sending/connection/test`, {
        from: "hello@acme.example",
      }),
    );

    expect(tested).toMatchObject({ status: 200, body: { to: workspace.owner.email } });
    // Only the Account's Owners and Admins reach it.
    const stranger = await api.signInWithMagicLink(testEmail("stranger"));
    expect(
      (
        await stranger.post(`/v1/accounts/${workspace.accountId}/sending/connection/test`, {
          from: "hello@acme.example",
        })
      ).status,
    ).toBe(404);
  });
});
