import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { createMemoryOutbox } from "../src/mail/mail.ts";
import { acceptingProviders, createTestApi, testEmail, type TestApi } from "./harness.ts";
import { json, publishBooking } from "./sending-fixtures.ts";

/**
 * Send from the editor (spec #50): a signed-in Manager or Editor sends a published
 * email to 1–50 recipients, each with their own details. Each one goes through `POST /v1/send`'s
 * path (the Workspace's Sending method) and is a row of the Sent log.
 */

const SEND = "/v1/templates/booking.confirmed/send";

const recipients = [
  { to: "ada@example.com", data: { firstName: "Ada", reference: "B-1" } },
  { to: "grace@example.com", data: { firstName: "Grace", reference: "B-2" } },
  { to: "alan@example.com", data: { firstName: "Alan", reference: "B-3" } },
];

describe("POST /v1/templates/{key}/send", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("sends the published email to each recipient with their details: one Sent row each", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);

    const sent = await json(workspace.owner.post(SEND, { recipients }));

    expect(sent).toEqual({
      status: 200,
      body: {
        results: [
          { to: "ada@example.com", status: "sent", sentId: expect.any(String) },
          { to: "grace@example.com", status: "sent", sentId: expect.any(String) },
          { to: "alan@example.com", status: "sent", sentId: expect.any(String) },
        ],
      },
    });
    const delivered = api.builtinSends.slice(-3);
    expect(delivered.map((mail) => [mail.to, mail.subject])).toEqual([
      ["ada@example.com", "Booking B-1 is confirmed"],
      ["grace@example.com", "Booking B-2 is confirmed"],
      ["alan@example.com", "Booking B-3 is confirmed"],
    ]);
    expect(delivered[1]?.html).toContain("<p>Hi Grace</p>");

    const log = await json(workspace.owner.get("/v1/sent"));
    expect(log.body.emails).toHaveLength(3);
    expect(log.body.emails.map((row: { to: string }) => row.to).toSorted()).toEqual([
      "ada@example.com",
      "alan@example.com",
      "grace@example.com",
    ]);
    expect(log.body.emails.every((row: { status: string }) => row.status === "sent")).toBe(true);
  });

  test("sends in the language asked for, and in English when none is", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    const french = await workspace.put("/v1/templates/booking.confirmed/slots/subject/fr", {
      value: "Réservation {{ reference }} confirmée",
    });
    expect(french.status).toBe(200);
    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);
    const one = [recipients[0]];

    expect((await workspace.owner.post(SEND, { recipients: one, locale: "fr" })).status).toBe(200);
    expect(api.builtinSends.at(-1)?.subject).toBe("Réservation B-1 confirmée");
    // A text French doesn't have falls back to the English, as for any send.
    expect(api.builtinSends.at(-1)?.html).toContain("<p>Hi Ada</p>");

    expect((await workspace.owner.post(SEND, { recipients: one })).status).toBe(200);
    expect(api.builtinSends.at(-1)?.subject).toBe("Booking B-1 is confirmed");

    // Not a language's code: refused before anyone is sent to.
    const before = api.builtinSends.length;
    expect((await workspace.owner.post(SEND, { recipients: one, locale: "French" })).status).toBe(
      400,
    );
    expect(api.builtinSends.length).toBe(before);
  });

  test("more than 50 people at once is refused, and no one is sent to", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    const before = api.builtinSends.length;
    const many = Array.from({ length: 51 }, (_, i) => ({
      to: `guest-${String(i)}@example.com`,
      data: { firstName: "Guest", reference: `B-${String(i)}` },
    }));

    expect((await workspace.owner.post(SEND, { recipients: many })).status).toBe(400);
    expect((await workspace.owner.post(SEND, { recipients: [] })).status).toBe(400);
    expect(api.builtinSends.length).toBe(before);
    expect((await json(workspace.owner.get("/v1/sent"))).body.emails).toEqual([]);

    expect((await workspace.owner.post(SEND, { recipients: many.slice(0, 50) })).status).toBe(200);
    expect(api.builtinSends.length).toBe(before + 50);
  });

  test("Editors send; a Viewer, a developer key and a send key are refused", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    const viewer = await workspace.addMember("viewer");
    const editor = await workspace.addMember("editor");
    const one = { recipients: recipients.slice(0, 1) };

    expect((await viewer.post(SEND, one)).status).toBe(403);
    expect((await workspace.post(SEND, one)).status).toBe(403);
    expect((await workspace.withKey(await workspace.sdkKey()).post(SEND, one)).status).toBe(403);
    expect((await json(workspace.owner.get("/v1/sent"))).body.emails).toEqual([]);

    expect(await json(editor.post(SEND, one))).toMatchObject({
      status: 200,
      body: { results: [{ to: "ada@example.com", status: "sent" }] },
    });
  });

  test("an email that isn't published is refused for everyone at once", async () => {
    const workspace = await api.createWorkspace("Acme");

    expect(await json(workspace.owner.post(SEND, { recipients }))).toMatchObject({
      status: 404,
      body: { error: { code: "not_published" } },
    });
    await publishBooking(workspace);
    expect(
      await json(workspace.owner.post("/v1/templates/password.reset/send", { recipients })),
    ).toMatchObject({ status: 404, body: { error: { code: "unknown_email" } } });
    expect((await workspace.owner.patch("/v1/sending", { method: "app" })).status).toBe(200);
    expect(await json(workspace.owner.post(SEND, { recipients }))).toMatchObject({
      status: 409,
      body: { error: { code: "sending_off" } },
    });
    expect((await json(workspace.owner.get("/v1/sent"))).body.emails).toEqual([]);
  });

  test("the audit log records the send, but not who it went to or their details", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);

    expect((await workspace.owner.post(SEND, { recipients })).status).toBe(200);

    const audit = await json(workspace.owner.get("/v1/audit"));
    const entry = audit.body.events.find((e: { path: string }) => e.path === SEND);
    expect(entry).toBeDefined();
    expect(JSON.stringify(entry)).not.toContain("ada@example.com");
    expect(JSON.stringify(entry)).not.toContain("Grace");
  });
});

describe("one recipient's failure", () => {
  let api: TestApi;
  beforeAll(async () => {
    // Resend refuses grace@, and accepts everyone else.
    api = await createTestApi({
      providers: async (request) => {
        const body = await request.clone().text();
        if (body.includes("grace@example.com")) {
          return Response.json({ message: "This address bounced before" }, { status: 422 });
        }
        return acceptingProviders(request);
      },
    });
  });
  afterAll(() => api.close());

  test("is that recipient's alone: they get its reason and Sent row, the others still go", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    for (const response of [
      await workspace.owner.put("/v1/sending/connection", {
        provider: "resend",
        apiKey: "re_live_secret_1234",
      }),
      await workspace.owner.patch("/v1/sending", { method: "provider" }),
    ]) {
      expect(response.status).toBe(200);
    }

    const sent = await json(workspace.owner.post(SEND, { recipients }));

    expect(sent).toMatchObject({
      status: 200,
      body: {
        results: [
          { to: "ada@example.com", status: "sent" },
          {
            to: "grace@example.com",
            status: "failed",
            sentId: expect.any(String),
            code: "delivery_failed",
            reason: expect.stringContaining("bounced"),
          },
          { to: "alan@example.com", status: "sent" },
        ],
      },
    });
    const log = await json(workspace.owner.get("/v1/sent"));
    expect(log.body.emails).toHaveLength(3);
    expect(
      log.body.emails.find((row: { to: string }) => row.to === "grace@example.com"),
    ).toMatchObject({ status: "failed", code: "delivery_failed" });
  });
});

describe("a send that breaks in an unexpected way", () => {
  test("a provider that accepts an email but answers with something unreadable: it was sent, so it says sent", async () => {
    const api = await createTestApi({
      providers: async (request) => {
        const body = await request.clone().text();
        if (body.includes("grace@example.com")) return new Response("OK", { status: 200 });
        return acceptingProviders(request);
      },
    });
    try {
      const workspace = await api.createWorkspace("Acme");
      await publishBooking(workspace);
      await workspace.owner.put("/v1/sending/connection", {
        provider: "resend",
        apiKey: "re_live_secret_1234",
      });
      await workspace.owner.patch("/v1/sending", { method: "provider" });

      const sent = await json(workspace.owner.post(SEND, { recipients }));
      expect(sent.body.results.map((r: { status: string }) => r.status)).toEqual([
        "sent",
        "sent",
        "sent",
      ]);
    } finally {
      await api.close();
    }
  });

  test("Livery's sender failing unexpectedly for one person: theirs is failed with a Sent row, the others go", async () => {
    const outbox = createMemoryOutbox();
    const api = await createTestApi({
      builtinSender: {
        async send(mail) {
          if (mail.to === "grace@example.com") throw new TypeError("Unexpected token < in JSON");
          return outbox.send(mail);
        },
      },
    });
    // The fault is Livery's own, so it goes to the server's log (docs/adr/0059).
    const logs = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const workspace = await api.createWorkspace("Acme");
      await publishBooking(workspace);

      const sent = await json(workspace.owner.post(SEND, { recipients }));
      expect(sent).toMatchObject({
        status: 200,
        body: {
          results: [
            { to: "ada@example.com", status: "sent" },
            {
              to: "grace@example.com",
              status: "failed",
              sentId: expect.any(String),
              code: "sending_unavailable",
            },
            { to: "alan@example.com", status: "sent" },
          ],
        },
      });
      expect(outbox.sent.map((mail) => mail.to)).toEqual(["ada@example.com", "alan@example.com"]);
      // It never reached Livery's sender, so it doesn't count toward today's sends.
      const log = await json(workspace.owner.get("/v1/sent"));
      expect(
        log.body.emails.find((row: { to: string }) => row.to === "grace@example.com"),
      ).toMatchObject({ status: "failed", code: "sending_unavailable" });
      expect(logs).toHaveBeenCalledOnce();
    } finally {
      logs.mockRestore();
      await api.close();
    }
  });
});

/** 50 different people, numbered from `from`. */
function fifty(from: number) {
  return {
    recipients: Array.from({ length: 50 }, (_, i) => ({
      to: `guest-${String(from + i)}@example.com`,
      data: { firstName: "Guest", reference: `B-${String(from + i)}` },
    })),
  };
}

describe("someone whose sign-in email isn't proven (docs/adr/0071)", () => {
  test("can't send from Livery, by the editor or by a send key, nor test a connection, until it is", async () => {
    const api = await createTestApi();
    try {
      // A password sign-up proves nothing about the address: it could be a stranger's.
      const email = testEmail("pat");
      const signedUp = await api.signUp(email);
      const [own] = (
        (await (await signedUp.get("/v1/workspaces")).json()) as {
          workspaces: { workspaceId: string }[];
        }
      ).workspaces;
      const pat = signedUp.in(own!.workspaceId);
      await pat.put("/v1/templates/booking.confirmed", {
        schema: { type: "object", properties: { firstName: { type: "string" } } },
        sample: { firstName: "Ada" },
      });
      await pat.put("/v1/templates/booking.confirmed/slots/subject/en-US", { value: "Hello" });
      await pat.put("/v1/templates/booking.confirmed/slots/body/en-US", { value: "<p>Hi</p>" });
      expect((await pat.post("/v1/publish")).status).toBe(201);
      const { key } = (await (
        await pat.post("/v1/keys", { kind: "send", name: "app" })
      ).json()) as { key: string };
      const sendWithKey = () =>
        api.fetch(new URL("http://localhost/v1/send"), {
          method: "POST",
          headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
          body: JSON.stringify({ email: "booking.confirmed", to: "victim@example.com" }),
        });
      const before = api.builtinSends.length;

      expect(
        await json(pat.post(SEND, { recipients: [{ to: "victim@example.com", data: {} }] })),
      ).toMatchObject({ status: 403, body: { error: { code: "email_not_verified" } } });
      expect(await json(sendWithKey())).toMatchObject({
        status: 403,
        body: { error: { code: "email_not_verified" } },
      });
      await pat.put("/v1/sending/connection", { provider: "resend", apiKey: "re_live_1234" });
      expect(await json(pat.post("/v1/sending/connection/test", {}))).toMatchObject({
        status: 403,
        body: { error: { code: "email_not_verified" } },
      });
      expect(api.builtinSends.length).toBe(before);
      expect(api.providerRequests).toEqual([]);

      // The emailed sign-in link proves it.
      const proven = (await api.signInWithMagicLink(email)).in(own!.workspaceId);
      expect(
        await json(proven.post(SEND, { recipients: [{ to: "guest@example.com", data: {} }] })),
      ).toMatchObject({ status: 200, body: { results: [{ status: "sent" }] } });
      expect((await sendWithKey()).status).toBe(200);
      const tested = proven.post("/v1/sending/connection/test", { from: "pat@acme.example" });
      expect((await tested).status).toBe(200);
    } finally {
      await api.close();
    }
  });
});

describe("built-in sending's daily cap", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("counts each person sent to from the editor, and refuses the ones past it", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    expect((await workspace.owner.post(SEND, fifty(0))).status).toBe(200);
    expect((await workspace.owner.post(SEND, fifty(50))).status).toBe(200);
    expect((await json(workspace.owner.get("/v1/sending/domain"))).body.dailyCap).toMatchObject({
      sentToday: 100,
    });
    const before = api.builtinSends.length;

    const past = await json(workspace.owner.post(SEND, { recipients: recipients.slice(0, 2) }));

    expect(past).toMatchObject({
      status: 200,
      body: {
        results: [
          { to: "ada@example.com", status: "refused", code: "unverified_domain_cap_reached" },
          { to: "grace@example.com", status: "refused", code: "unverified_domain_cap_reached" },
        ],
      },
    });
    expect(api.builtinSends.length).toBe(before);
  });
});
