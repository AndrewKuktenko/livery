import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";
import { json, publishBooking } from "./sending-fixtures.ts";
import {
  sesNotification,
  signedSnsBody,
  TEST_CERT_URL,
  TEST_TOPIC_ARN,
  testCertificate,
} from "./sns-fixtures.ts";
import { generateKeyPairSync } from "node:crypto";

/**
 * Built-in sending (docs/adr/0059): from Livery's address until the Workspace's own domain is
 * verified, then from the address its Manager chose; at most 100 emails a day from Livery's
 * address; and paused when SES's notifications (a signed SNS webhook) show too many bounces or
 * complaints. SES is in memory (`api.identities`) and SNS is a locally generated certificate.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const booking = (to = "ada@example.com") => ({
  email: "booking.confirmed",
  to,
  data: { firstName: "Ada", reference: "B-1042" },
});

async function sendMany(send: ReturnType<WorkspaceSession["withKey"]>, times: number) {
  const statuses: number[] = [];
  for (let i = 0; i < times; i++) {
    statuses.push((await send.post("/v1/send", booking(`guest-${String(i)}@example.com`))).status);
  }
  return statuses;
}

describe("the From address", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("is Livery's until the Workspace's own domain is verified, then the chosen address", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    const send = workspace.withKey(await workspace.sdkKey());

    expect((await send.post("/v1/send", booking())).status).toBe(200);
    const livery = api.builtinSends.at(-1)!.from;
    // From the slug: the Workspace's name in words.
    expect(livery).toBe('"Acme Bookings" <acme@mail.livery.test>');
    const liveryAddress = livery.slice(livery.indexOf("<") + 1, -1);
    expect((await json(workspace.owner.get("/v1/sending/domain"))).body).toEqual({
      sendsFrom: liveryAddress,
      liveryAddress,
      domain: null,
      accountDomain: null,
      dailyCap: { limit: 100, sentToday: 1 },
      paused: null,
      domainsAvailable: true,
    });

    const added = await json(
      workspace.owner.put("/v1/sending/domain", { fromAddress: "bookings@Acme.example" }),
    );
    expect(added.status).toBe(200);
    expect(added.body).toMatchObject({
      sendsFrom: liveryAddress,
      domain: {
        domain: "acme.example",
        fromAddress: "bookings@acme.example",
        status: "pending",
        verifiedAt: null,
      },
    });
    const tokens = [...api.identities.identities.get("acme.example")!.dkimTokens];
    expect(tokens).toHaveLength(3);
    expect(added.body.domain.records).toEqual([
      ...tokens.map((token) => ({
        type: "CNAME",
        purpose: "dkim",
        name: `${token}._domainkey.acme.example`,
        host: `${token}._domainkey`,
        value: `${token}.dkim.amazonses.com`,
        priority: null,
        status: "pending",
      })),
      {
        type: "MX",
        purpose: "mail_from_mx",
        name: "livery.acme.example",
        host: "livery",
        value: "feedback-smtp.us-east-1.amazonses.com",
        priority: 10,
        status: "pending",
      },
      {
        type: "TXT",
        purpose: "mail_from_spf",
        name: "livery.acme.example",
        host: "livery",
        value: "v=spf1 include:amazonses.com ~all",
        priority: null,
        status: "pending",
      },
      {
        type: "TXT",
        purpose: "dmarc",
        name: "_dmarc.acme.example",
        host: "_dmarc",
        value: "v=DMARC1; p=none;",
        priority: null,
        status: "recommended",
      },
    ]);
    // SES was asked for the identity with its MAIL FROM domain.
    expect(api.identities.identities.get("acme.example")?.mailFromDomain).toBe(
      "livery.acme.example",
    );

    // Not verified yet: still from Livery's address.
    expect((await send.post("/v1/send", booking())).status).toBe(200);
    expect(api.builtinSends.at(-1)!.from).toBe(livery);
    const waiting = await json(workspace.owner.post("/v1/sending/domain/check"));
    expect(waiting.body).toMatchObject({ domain: { status: "pending" }, sendsFrom: liveryAddress });

    api.identities.verify("acme.example");
    const checked = await json(workspace.owner.post("/v1/sending/domain/check"));
    expect(checked.body).toMatchObject({
      sendsFrom: "bookings@acme.example",
      dailyCap: null,
      domain: { status: "verified", verifiedAt: expect.any(String) },
    });
    expect(checked.body.domain.records.map((record: { status: string }) => record.status)).toEqual([
      "verified",
      "verified",
      "verified",
      "verified",
      "verified",
      "recommended",
    ]);

    expect((await send.post("/v1/send", booking("grace@example.com"))).status).toBe(200);
    expect(api.builtinSends.at(-1)).toMatchObject({
      from: '"Acme Bookings" <bookings@acme.example>',
      replyTo: "help@acme.example",
      to: "grace@example.com",
    });

    // A new address on the same domain needs nothing new.
    expect(
      (await json(workspace.owner.put("/v1/sending/domain", { fromAddress: "hello@acme.example" })))
        .body,
    ).toMatchObject({ sendsFrom: "hello@acme.example", domain: { status: "verified" } });

    // Stopping goes back to Livery's address, and deletes the identity.
    const removed = await json(workspace.owner.delete("/v1/sending/domain"));
    expect(removed.body).toMatchObject({ sendsFrom: liveryAddress, domain: null });
    expect(api.identities.identities.has("acme.example")).toBe(false);
    expect((await send.post("/v1/send", booking())).status).toBe(200);
    expect(api.builtinSends.at(-1)!.from).toBe(livery);
  });

  test("a domain another Workspace uses, or Livery's own, is refused", async () => {
    const first = await api.createWorkspace("First");
    const second = await api.createWorkspace("Second");
    expect(
      (await first.owner.put("/v1/sending/domain", { fromAddress: "hi@shared.example" })).status,
    ).toBe(200);

    expect(
      await json(second.owner.put("/v1/sending/domain", { fromAddress: "yo@shared.example" })),
    ).toMatchObject({ status: 409, body: { error: { code: "domain_in_use" } } });
    expect(
      await json(second.owner.put("/v1/sending/domain", { fromAddress: "me@livery.test" })),
    ).toMatchObject({ status: 422, body: { error: { code: "domain_not_allowed" } } });
    expect(
      await json(
        second.owner.put("/v1/sending/domain", { fromAddress: "me@news.mail.livery.test" }),
      ),
    ).toMatchObject({ status: 422 });
    // The second Workspace has nothing half set up.
    expect((await json(second.owner.get("/v1/sending/domain"))).body.domain).toBeNull();

    // Once SES gives up on the first one's records, the domain is free.
    api.identities.fail("shared.example");
    expect((await json(first.owner.post("/v1/sending/domain/check"))).body.domain.status).toBe(
      "failed",
    );
    expect(
      (await second.owner.put("/v1/sending/domain", { fromAddress: "yo@shared.example" })).status,
    ).toBe(200);
  });

  test("only Managers see or set it up", async () => {
    const workspace = await api.createWorkspace("Acme");
    const editor = await workspace.addMember("editor");

    expect((await editor.get("/v1/sending/domain")).status).toBe(403);
    expect(
      (await editor.put("/v1/sending/domain", { fromAddress: "x@acme-editor.example" })).status,
    ).toBe(403);
    // A Manager's developer key reads it, but setting it up takes signing in.
    expect((await workspace.get("/v1/sending/domain")).status).toBe(200);
    expect(
      (await workspace.put("/v1/sending/domain", { fromAddress: "x@acme-key.example" })).status,
    ).toBe(403);
  });
});

/** Another Workspace of `workspace`'s Account, its Owner signed in there, with "booking.confirmed" live. */
async function sibling(workspace: WorkspaceSession, name: string) {
  const made = await json(
    workspace.owner.post("/v1/workspaces", { name, accountId: workspace.accountId }),
  );
  expect(made.status).toBe(201);
  const owner = workspace.owner.in(made.body.workspaceId);
  await publishBooking({ ...owner, owner } as unknown as WorkspaceSession);
  const key = await json(owner.post("/v1/keys", { kind: "send", mode: "live", name: "send" }));
  return { owner, send: workspace.withKey(key.body.key as string) };
}

describe("the Account's domain (docs/adr/0078)", () => {
  let api: TestApi;
  let now = new Date("2026-11-08T09:00:00Z");
  beforeAll(async () => {
    api = await createTestApi({ clock: () => now });
  });
  afterAll(() => api.close());

  test("an Owner verifies it once, and every Workspace without its own sends from it", async () => {
    const riverside = await api.createWorkspace("Riverside Towers");
    await publishBooking(riverside);
    const towers = riverside.withKey(await riverside.sdkKey());
    const maple = await sibling(riverside, "Maple Court");
    const harbor = await sibling(riverside, "Harbor Lodge");
    const base = `/v1/accounts/${riverside.accountId}/sending/domain`;

    expect((await json(riverside.owner.in("").get(base))).body).toEqual({
      domain: null,
      dailyCap: { limit: 100, sentToday: 0 },
      paused: null,
      domainsAvailable: true,
    });
    const added = await json(
      riverside.owner.in("").put(base, { fromAddress: "hello@Riverside.example" }),
    );
    expect(added).toMatchObject({
      status: 200,
      body: {
        domain: {
          domain: "riverside.example",
          fromAddress: "hello@riverside.example",
          status: "pending",
        },
        dailyCap: { limit: 100 },
      },
    });
    // The same copy-paste records as a Workspace's own domain.
    expect(added.body.domain.records.map((r: { purpose: string }) => r.purpose)).toEqual([
      "dkim",
      "dkim",
      "dkim",
      "mail_from_mx",
      "mail_from_spf",
      "dmarc",
    ]);

    // Harbor Lodge verifies a domain of its own, which wins there.
    await harbor.owner.put("/v1/sending/domain", { fromAddress: "desk@harbor.example" });
    api.identities.verify("harbor.example");
    await harbor.owner.post("/v1/sending/domain/check");

    // Waiting for its records: Livery's addresses, as before.
    expect((await towers.post("/v1/send", booking())).status).toBe(200);
    expect(api.builtinSends.at(-1)!.from).toContain("<riverside-towers@mail.livery.test>");
    expect((await json(maple.owner.get("/v1/sending/domain"))).body).toMatchObject({
      sendsFrom: "maple-court@mail.livery.test",
      accountDomain: { domain: "riverside.example", status: "pending" },
      domain: null,
    });

    api.identities.verify("riverside.example");
    const checked = await json(riverside.owner.in("").post(`${base}/check`));
    expect(checked.body).toMatchObject({ domain: { status: "verified" }, dailyCap: null });

    // Which From each Workspace uses now.
    expect((await towers.post("/v1/send", booking())).status).toBe(200);
    expect(api.builtinSends.at(-1)!.from).toBe('"Acme Bookings" <hello@riverside.example>');
    expect((await maple.send.post("/v1/send", booking())).status).toBe(200);
    expect(api.builtinSends.at(-1)!.from).toBe('"Acme Bookings" <hello@riverside.example>');
    expect((await harbor.send.post("/v1/send", booking())).status).toBe(200);
    expect(api.builtinSends.at(-1)!.from).toBe('"Acme Bookings" <desk@harbor.example>');
    expect((await json(maple.owner.get("/v1/sending/domain"))).body).toMatchObject({
      sendsFrom: "hello@riverside.example",
      accountDomain: {
        domain: "riverside.example",
        fromAddress: "hello@riverside.example",
        status: "verified",
      },
      dailyCap: null,
    });
    // Its sends-from, beside the Brand.
    expect((await json(maple.owner.get("/v1/sending/from"))).body).toMatchObject({
      address: "hello@riverside.example",
      ownDomain: true,
    });

    // Stopping it: Livery's address again.
    expect((await json(riverside.owner.in("").delete(base))).body.domain).toBeNull();
    expect(api.identities.identities.has("riverside.example")).toBe(false);
    expect((await maple.send.post("/v1/send", booking())).status).toBe(200);
    expect(api.builtinSends.at(-1)!.from).toContain("<maple-court@mail.livery.test>");
  });

  test("verified, it lifts the Account-wide cap on Livery's address", async () => {
    now = new Date("2026-11-08T10:00:00Z");
    const acme = await api.createWorkspace("Acme Cap");
    await publishBooking(acme);
    const send = acme.withKey(await acme.sdkKey());
    const other = await sibling(acme, "Acme Cap West");
    expect(await sendMany(send, 60)).toEqual(Array.from({ length: 60 }, () => 200));
    expect(await sendMany(other.send, 40)).toEqual(Array.from({ length: 40 }, () => 200));
    expect((await send.post("/v1/send", booking())).status).toBe(429);
    expect((await other.send.post("/v1/send", booking())).status).toBe(429);

    const base = `/v1/accounts/${acme.accountId}/sending/domain`;
    await acme.owner.put(base, { fromAddress: "news@acme-account.example" });
    api.identities.verify("acme-account.example");
    await acme.owner.post(`${base}/check`);

    expect(await sendMany(send, 2)).toEqual([200, 200]);
    expect(await sendMany(other.send, 2)).toEqual([200, 200]);
    expect(api.builtinSends.at(-1)!.from).toContain("<news@acme-account.example>");
    expect((await json(acme.owner.get(base))).body.dailyCap).toBeNull();
  });

  test("its domain is its own: no Workspace or other Account takes it, and only its Owners and Admins set it up", async () => {
    const first = await api.createWorkspace("First Account");
    const stranger = await api.createWorkspace("Stranger");
    const firstBase = `/v1/accounts/${first.accountId}/sending/domain`;
    expect(
      (await first.owner.put(firstBase, { fromAddress: "hi@first-acct.example" })).status,
    ).toBe(200);

    expect(
      await json(first.owner.put("/v1/sending/domain", { fromAddress: "desk@first-acct.example" })),
    ).toMatchObject({
      status: 409,
      body: {
        error: { code: "domain_in_use", message: expect.stringContaining("your account's domain") },
      },
    });
    expect(
      await json(
        stranger.owner.put(`/v1/accounts/${stranger.accountId}/sending/domain`, {
          fromAddress: "x@first-acct.example",
        }),
      ),
    ).toMatchObject({ status: 409, body: { error: { code: "domain_in_use" } } });
    expect((await first.owner.put(firstBase, { fromAddress: "me@mail.livery.test" })).status).toBe(
      422,
    );

    // Not their Account: no such Account. A Workspace's Manager isn't the Account's.
    expect((await stranger.owner.get(firstBase)).status).toBe(404);
    const manager = await first.addMember("manager");
    expect((await manager.get(firstBase)).status).toBe(404);
    // A developer key reads nothing of it, and setting it up takes signing in.
    expect((await first.put(firstBase, { fromAddress: "x@first-key.example" })).status).not.toBe(
      200,
    );
  });
});

describe("the daily cap", () => {
  let api: TestApi;
  let now = new Date();
  beforeAll(async () => {
    api = await createTestApi({ clock: () => now });
  });
  afterAll(() => api.close());

  test("100 emails a day from Livery's address, until the domain is verified", async () => {
    now = new Date("2026-11-08T09:00:00Z");
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    const send = workspace.withKey(await workspace.sdkKey());

    expect(await sendMany(send, 100)).toEqual(Array.from({ length: 100 }, () => 200));
    const before = api.builtinSends.length;
    const refused = await json(send.post("/v1/send", booking("one-too-many@example.com")));

    expect(refused).toMatchObject({
      status: 429,
      body: { error: { code: "unverified_domain_cap_reached", sentId: expect.any(String) } },
    });
    expect(api.builtinSends.length).toBe(before);
    const logged = await json(workspace.owner.get(`/v1/sent/${refused.body.error.sentId}`));
    expect(logged.body).toMatchObject({
      to: "one-too-many@example.com",
      status: "refused",
      code: "unverified_domain_cap_reached",
    });
    expect((await json(workspace.owner.get("/v1/sending/domain"))).body.dailyCap).toEqual({
      limit: 100,
      sentToday: 100,
    });

    // The next UTC day starts over.
    now = new Date("2026-11-09T00:00:01Z");
    expect((await send.post("/v1/send", booking())).status).toBe(200);
    expect(await sendMany(send, 99)).toEqual(Array.from({ length: 99 }, () => 200));
    expect((await send.post("/v1/send", booking())).status).toBe(429);

    // A verified domain lifts it.
    await workspace.owner.put("/v1/sending/domain", { fromAddress: "bookings@acme-cap.example" });
    api.identities.verify("acme-cap.example");
    await workspace.owner.post("/v1/sending/domain/check");
    expect(await sendMany(send, 3)).toEqual([200, 200, 200]);
    expect(api.builtinSends.at(-1)!.from).toContain("<bookings@acme-cap.example>");
  });

  test("a send that never reached SES doesn't count", async () => {
    now = new Date("2026-11-10T09:00:00Z");
    const failing = await createTestApi({
      clock: () => now,
      builtinSender: {
        send: async () => {
          const { MailError } = await import("../src/mail/mail.ts");
          throw new MailError("Throttling", "SES is busy");
        },
      },
    });
    try {
      const workspace = await failing.createWorkspace("Acme");
      await publishBooking(workspace);
      const send = workspace.withKey(await workspace.sdkKey());
      expect((await send.post("/v1/send", booking())).status).toBe(503);
      expect((await json(workspace.owner.get("/v1/sending/domain"))).body.dailyCap).toEqual({
        limit: 100,
        sentToday: 0,
      });
    } finally {
      await failing.close();
    }
  });

  // Seen in production on 2026-11-25: Livery's own AWS user wasn't allowed to send, and the
  // customer read its account number and user name on the Sent page.
  test("a send Livery's own SES refuses is Livery's fault, said without AWS's words", async () => {
    const said =
      "SES refused the email (403 AccessDeniedException): User 'arn:aws:iam::123456789012:user/livery-ses' is not authorized to perform 'ses:SendEmail'";
    const failing = await createTestApi({
      builtinSender: {
        send: async () => {
          const { MailError } = await import("../src/mail/mail.ts");
          throw new MailError("AccessDeniedException", said);
        },
      },
    });
    const logs = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const workspace = await failing.createWorkspace("Acme");
      await publishBooking(workspace);
      const send = workspace.withKey(await workspace.sdkKey());

      const refused = await json(send.post("/v1/send", booking()));

      expect(refused).toMatchObject({
        status: 503,
        body: { error: { code: "sending_unavailable", sentId: expect.any(String) } },
      });
      expect(refused.body.error.message).toBe(
        "Livery couldn't send this email: its own sending has a fault. Try again later, or connect your own email provider.",
      );
      const logged = await json(workspace.owner.get(`/v1/sent/${refused.body.error.sentId}`));
      expect(logged.body).toMatchObject({ status: "failed", code: "sending_unavailable" });
      expect(JSON.stringify(logged.body)).not.toMatch(/arn:aws|SES|AccessDenied/);
      // The operator still gets AWS's words, in the server's log.
      expect(logs.mock.calls.flat().map(String).join("\n")).toContain("AccessDeniedException");
    } finally {
      logs.mockRestore();
      await failing.close();
    }
  });
});

describe("bounces and complaints", () => {
  let api: TestApi;
  let now = new Date();
  beforeAll(async () => {
    api = await createTestApi({ clock: () => now });
  });
  afterAll(() => api.close());

  async function sendingAcme(times: number) {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    const send = workspace.withKey(await workspace.sdkKey());
    expect(await sendMany(send, times)).toEqual(Array.from({ length: times }, () => 200));
    return { workspace, send };
  }

  const notify = (message: ReturnType<typeof sesNotification>) =>
    api.postSns(signedSnsBody(message));

  test("above 5% permanent bounces over 7 days pauses the Account and emails its Owner", async () => {
    now = new Date();
    const { workspace, send } = await sendingAcme(20);

    // 1 of 20 is 5%, not above it; a full inbox (a transient bounce) doesn't count.
    const first = sesNotification({ type: "Bounce", workspaceId: workspace.workspaceId });
    expect((await notify(first)).status).toBe(200);
    expect(
      (
        await notify(
          sesNotification({
            type: "Bounce",
            workspaceId: workspace.workspaceId,
            bounceType: "Transient",
          }),
        )
      ).status,
    ).toBe(200);
    // SNS may deliver a message twice: it counts once.
    expect((await notify(first)).status).toBe(200);
    expect((await json(workspace.owner.get("/v1/sending/domain"))).body.paused).toBeNull();
    expect((await send.post("/v1/send", booking())).status).toBe(200);

    // 2 of 21 is above 5%.
    expect(
      (await notify(sesNotification({ type: "Bounce", workspaceId: workspace.workspaceId })))
        .status,
    ).toBe(200);

    expect((await json(workspace.owner.get("/v1/sending/domain"))).body.paused).toEqual({
      since: expect.any(String),
      reason: "bounces",
    });
    const mail = api.outbox.filter((m) => m.to === workspace.owner.email);
    expect(mail.at(-1)).toMatchObject({ subject: expect.stringMatching(/^Livery paused sending/) });
    expect(mail.at(-1)?.text).toContain("2 of the 21 emails it sent in the last 7 days bounced");

    const before = api.builtinSends.length;
    const refused = await json(send.post("/v1/send", booking("after-pause@example.com")));
    expect(refused).toMatchObject({ status: 409, body: { error: { code: "sending_paused" } } });
    expect(api.builtinSends.length).toBe(before);
    const logged = await json(workspace.owner.get(`/v1/sent/${refused.body.error.sentId}`));
    expect(logged.body).toMatchObject({ to: "after-pause@example.com", status: "refused" });
    // The Owner is told once.
    await notify(sesNotification({ type: "Bounce", workspaceId: workspace.workspaceId }));
    expect(api.outbox.filter((m) => m.to === workspace.owner.email)).toHaveLength(mail.length);
  });

  test("one complaint in 20 emails is above 0.1%", async () => {
    now = new Date();
    const { workspace, send } = await sendingAcme(20);

    await notify(sesNotification({ type: "Complaint", workspaceId: workspace.workspaceId }));

    expect((await json(workspace.owner.get("/v1/sending/domain"))).body.paused).toMatchObject({
      reason: "complaints",
    });
    expect((await send.post("/v1/send", booking())).status).toBe(409);
  });

  test("a few emails say too little, and bounces older than 7 days don't count", async () => {
    now = new Date(Date.now() - 8 * DAY_MS);
    const { workspace, send } = await sendingAcme(3);
    for (let i = 0; i < 2; i++) {
      await notify(sesNotification({ type: "Bounce", workspaceId: workspace.workspaceId }));
    }
    expect((await json(workspace.owner.get("/v1/sending/domain"))).body.paused).toBeNull();

    // A week later, those 3 emails and 2 bounces have left the window.
    now = new Date();
    expect(await sendMany(send, 20)).toEqual(Array.from({ length: 20 }, () => 200));
    await notify(sesNotification({ type: "Bounce", workspaceId: workspace.workspaceId }));
    expect((await json(workspace.owner.get("/v1/sending/domain"))).body.paused).toBeNull();
  });
});

describe("the SES notifications webhook", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("confirms its topic's subscription", async () => {
    const response = await api.postSns(
      signedSnsBody({
        Type: "SubscriptionConfirmation",
        MessageId: "a1b2c3",
        TopicArn: TEST_TOPIC_ARN,
        Message: "You have chosen to subscribe to the topic.",
        Timestamp: new Date().toISOString(),
        Token: "token-1",
        SubscribeURL: `https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription&TopicArn=${TEST_TOPIC_ARN}&Token=token-1`,
      }),
    );

    expect(response.status).toBe(200);
    expect(api.snsConfirmations).toEqual([expect.stringContaining("Token=token-1")]);
  });

  test("refuses what SNS didn't sign for its topic", async () => {
    const workspace = await api.createWorkspace("Acme");
    const message = sesNotification({ type: "Complaint", workspaceId: workspace.workspaceId });
    const otherKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    testCertificate();

    const refusals = [
      // Signed by some other key.
      signedSnsBody(message, { key: otherKey }),
      // Another topic, however well signed.
      signedSnsBody(
        sesNotification(
          { type: "Complaint", workspaceId: workspace.workspaceId },
          "arn:aws:sns:us-east-1:000000000000:someone-elses",
        ),
      ),
      // A certificate from somewhere that isn't SNS.
      signedSnsBody(message, { certUrl: "https://sns.example.com/cert.pem" }),
      signedSnsBody(message, { certUrl: TEST_CERT_URL.replace("https:", "http:") }),
      // The message changed after it was signed.
      JSON.stringify({ ...JSON.parse(signedSnsBody(message)), Message: "{}" }),
      "not json at all",
    ];
    for (const body of refusals) {
      expect(await json(api.postSns(body))).toMatchObject({
        status: 403,
        body: { error: { code: "invalid_signature" } },
      });
    }
    // SNS's older SHA1 signatures are still SNS's.
    expect((await api.postSns(signedSnsBody(message, { signatureVersion: "1" }))).status).toBe(200);
  });
});
