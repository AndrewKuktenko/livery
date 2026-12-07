import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApi, testEmail, type TestApi } from "./harness.ts";
import { json, publishBooking } from "./sending-fixtures.ts";

/**
 * `POST /v1/send` (docs/adr/0051): a send key renders the published Version and the Workspace's
 * Sending method delivers it. Built-in sending goes to Livery's own sender (the in-memory outbox
 * here, as in development until built-in sending is switched on); every send is a Sent log row.
 */

const booking = (to = "ada@example.com") => ({
  email: "booking.confirmed",
  to,
  data: { firstName: "Ada", reference: "B-1042" },
});

describe("POST /v1/send with built-in sending", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("renders the published Version and sends it from Livery's domain as the Workspace", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    const send = workspace.withKey(await workspace.sdkKey());

    const sent = await json(send.post("/v1/send", booking()));

    expect(sent).toEqual({
      status: 200,
      body: {
        sentId: expect.any(String),
        status: "sent",
        test: false,
        version: 1,
        messageId: expect.any(String),
      },
    });
    const delivered = api.builtinSends.at(-1);
    expect(delivered).toMatchObject({
      to: "ada@example.com",
      subject: "Booking B-1042 is confirmed",
      replyTo: "help@acme.example",
    });
    // From Livery's sending domain, as the Workspace, until its own domain is verified (#63).
    expect(delivered?.from).toMatch(/^"Acme Bookings" <[a-z0-9-]+@mail\.livery\.test>$/);
    expect(delivered?.html).toContain("<p>Hi Ada</p>");

    const log = await json(workspace.owner.get("/v1/sent"));
    expect(log.body.emails).toEqual([
      expect.objectContaining({
        sentId: sent.body.sentId,
        email: "booking.confirmed",
        to: "ada@example.com",
        subject: "Booking B-1042 is confirmed",
        status: "sent",
        test: false,
        method: "builtin",
        version: 1,
        hasHtml: false,
      }),
    ]);
  });

  test("only send keys send: a developer key and a signed-in person are refused", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);

    expect((await workspace.post("/v1/send", booking())).status).toBe(403);
    expect((await workspace.owner.post("/v1/send", booking())).status).toBe(403);
    expect(
      api.builtinSends.filter((m) => m.to === "ada@example.com" && m.subject.includes("B-1042")),
    ).toHaveLength(1);
  });

  test("an email that isn't published, or nothing published at all, is a 404", async () => {
    const workspace = await api.createWorkspace("Acme");
    const send = workspace.withKey(await workspace.sdkKey());

    expect(await json(send.post("/v1/send", booking()))).toMatchObject({
      status: 404,
      body: { error: { code: "not_published" } },
    });
    await publishBooking(workspace);
    expect(
      await json(send.post("/v1/send", { ...booking(), email: "password.reset" })),
    ).toMatchObject({ status: 404, body: { error: { code: "unknown_email" } } });
  });

  test("an Account send key names its Workspace in the body, by ID or slug", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    const created = await json(
      workspace.owner
        .in("")
        .post(`/v1/accounts/${workspace.accountId}/keys`, { kind: "send", name: "platform" }),
    );
    const send = workspace.withKey(created.body.key);

    expect(await json(send.post("/v1/send", booking()))).toMatchObject({
      status: 400,
      body: { error: { code: "workspace_required" } },
    });
    const named = await json(
      send.post("/v1/send", { ...booking("grace@example.com"), workspace: workspace.workspaceId }),
    );
    expect(named).toMatchObject({ status: 200, body: { status: "sent" } });
    expect(api.builtinSends.at(-1)?.to).toBe("grace@example.com");

    const other = await api.createWorkspace("Other");
    expect(
      await json(send.post("/v1/send", { ...booking(), workspace: other.workspaceId })),
    ).toMatchObject({ status: 403, body: { error: { code: "workspace_not_in_account" } } });
  });

  test("a Workspace key that names another Workspace in the body is refused", async () => {
    const workspace = await api.createWorkspace("Acme");
    const other = await api.createWorkspace("Other");
    await publishBooking(workspace);
    const send = workspace.withKey(await workspace.sdkKey());

    expect(
      await json(send.post("/v1/send", { ...booking(), workspace: other.workspaceId })),
    ).toMatchObject({ status: 403, body: { error: { code: "workspace_mismatch" } } });
  });
});

describe("built-in sending switched off (LIVERY_BUILTIN_SENDING unset)", () => {
  test("the Sending pages say so, and a send through it answers 503 sending_unavailable", async () => {
    const api = await createTestApi({ builtinSendingOff: true });
    try {
      const workspace = await api.createWorkspace("Acme");
      await publishBooking(workspace);

      expect((await json(workspace.owner.get("/v1/sending"))).body).toMatchObject({
        method: "builtin",
        builtinSending: "off",
      });
      expect(
        (await json(workspace.owner.in("").get(`/v1/accounts/${workspace.accountId}/sending`)))
          .body,
      ).toMatchObject({ method: "builtin", builtinSending: "off" });
      const send = workspace.withKey(await workspace.sdkKey());
      expect(await json(send.post("/v1/send", booking()))).toMatchObject({
        status: 503,
        body: { error: { code: "sending_unavailable" } },
      });
    } finally {
      await api.close();
    }

    // Where it's on (and in development), they say on.
    const on = await createTestApi();
    try {
      const workspace = await on.createWorkspace("Acme");
      expect((await json(workspace.owner.get("/v1/sending"))).body).toMatchObject({
        builtinSending: "on",
      });
    } finally {
      await on.close();
    }
  });
});

describe("test keys", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("a test key never delivers: the email lands in the Test inbox, with its HTML", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    const testKey = await workspace.owner.createKey("send", "staging", "test");
    const before = api.builtinSends.length;
    const recipient = testEmail("customer");

    const sent = await json(workspace.withKey(testKey).post("/v1/send", booking(recipient)));

    expect(sent).toMatchObject({
      status: 200,
      body: { status: "sent", test: true, messageId: null },
    });
    expect(api.builtinSends.length).toBe(before);
    expect(api.builtinSends.some((mail) => mail.to === recipient)).toBe(false);

    // The Sent log shows only real sends; the Test inbox shows this one.
    expect((await json(workspace.owner.get("/v1/sent"))).body.emails).toEqual([]);
    const inbox = await json(workspace.owner.get("/v1/sent?test=true"));
    expect(inbox.body.emails).toEqual([
      expect.objectContaining({
        sentId: sent.body.sentId,
        to: recipient,
        test: true,
        hasHtml: true,
      }),
    ]);
    const opened = await json(workspace.owner.get(`/v1/sent/${sent.body.sentId}`));
    expect(opened.body.html).toContain("<p>Hi Ada</p>");
  });

  test("a test key doesn't deliver through a provider either", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    expect(
      (
        await workspace.owner.put("/v1/sending/connection", {
          provider: "resend",
          apiKey: "re_live_secret_1234",
        })
      ).status,
    ).toBe(200);
    expect((await workspace.owner.patch("/v1/sending", { method: "provider" })).status).toBe(200);
    const testKey = await workspace.owner.createKey("send", "staging", "test");

    const sent = await json(workspace.withKey(testKey).post("/v1/send", booking()));

    expect(sent).toMatchObject({ status: 200, body: { test: true } });
    expect(api.providerRequests).toEqual([]);
  });
});
