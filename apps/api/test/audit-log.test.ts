import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

interface AuditEvent {
  at: string;
  memberId: string | null;
  keyId: string | null;
  method: string;
  path: string;
  body: Record<string, unknown> | null;
  change: { before: string | null; after: string | null } | null;
  summary: string;
}

async function auditLog(workspace: WorkspaceSession, query = ""): Promise<AuditEvent[]> {
  const response = await workspace.owner.get(`/v1/audit${query}`);
  expect(response.status).toBe(200);
  return ((await response.json()) as { events: AuditEvent[] }).events;
}

async function ok(response: Promise<Response>): Promise<Response> {
  const settled = await response;
  if (settled.status >= 300) throw new Error(`${settled.status}: ${await settled.text()}`);
  return settled;
}

/** The newest `n` entries' sentences, oldest first. */
async function sentences(workspace: WorkspaceSession, n: number): Promise<string[]> {
  const events = await auditLog(workspace);
  return events
    .slice(0, n)
    .map((event) => event.summary)
    .toReversed();
}

/** A text of an email, by its key and Slot. */
const textPath = (key: string, slot: string) => `/v1/templates/${key}/slots/${slot}/en-US`;

describe("audit log: what an agent changed", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("a Theme write records the value before and after", async () => {
    const acme = await api.createWorkspace("Acme");
    await ok(acme.owner.put("/v1/theme/footer", { value: "Owner footer" }));
    await ok(acme.put("/v1/theme/footer", { value: "Agent footer" }));

    const [byAgent, bySession] = await auditLog(acme);

    expect(byAgent).toMatchObject({
      keyId: expect.any(String),
      method: "PUT",
      path: "/v1/theme/footer",
      change: { before: "Owner footer", after: "Agent footer" },
    });
    expect(bySession).toMatchObject({
      keyId: null,
      change: { before: null, after: "Owner footer" },
    });
  });

  test("clearing a value records the value it removed", async () => {
    const acme = await api.createWorkspace("Acme");
    await ok(acme.put("/v1/theme/primaryColor", { value: "#112233" }));
    await ok(acme.delete("/v1/theme/primaryColor"));

    const [cleared] = await auditLog(acme);
    expect(cleared).toMatchObject({
      method: "DELETE",
      path: "/v1/theme/primaryColor",
      change: { before: "#112233", after: null },
    });
  });

  test("a Slot write records its Template, Slot and locale in the path, with before and after", async () => {
    const acme = await api.createWorkspace("Acme");
    await ok(
      acme.put("/v1/templates/booking.confirmed", {
        schema: { type: "object" },
        sample: { guest: "Ada Lovelace" },
      }),
    );
    const slot = "/v1/templates/booking.confirmed/slots/body/fr";
    await ok(acme.put(slot, { value: "<p>Bonjour</p>" }));
    await ok(acme.delete(slot));

    const [cleared, added, pushed] = await auditLog(acme);
    expect(added).toMatchObject({
      path: slot,
      change: { before: null, after: "<p>Bonjour</p>" },
    });
    expect(cleared).toMatchObject({ change: { before: "<p>Bonjour</p>", after: null } });
    // A push records the schema but not the sample payload.
    expect(pushed).toMatchObject({
      path: "/v1/templates/booking.confirmed",
      body: { schema: { type: "object" } },
    });
    expect(JSON.stringify(pushed)).not.toContain("Ada Lovelace");
  });

  test("one person's autosaves of one field are one entry, from its first before to its last after", async () => {
    const acme = await api.createWorkspace("Acme");
    const footer = "/v1/theme/footer";
    await ok(acme.owner.put(footer, { value: "Th" }));
    await ok(acme.owner.put(footer, { value: "Thanks" }));
    await ok(acme.owner.put(footer, { value: "Thanks for staying" }));
    // Someone else's save of the field, or a save of another field, starts a new entry.
    await ok(acme.put(footer, { value: "Agent" }));
    await ok(acme.owner.put(footer, { value: "Mine again" }));
    await ok(acme.owner.put("/v1/theme/textColor", { value: "#333333" }));
    await ok(acme.owner.put(footer, { value: "Mine once more" }));

    const events = await auditLog(acme);
    expect(events.slice(0, 5).map((event) => event.change)).toEqual([
      { before: "Mine again", after: "Mine once more" },
      { before: null, after: "#333333" },
      { before: "Agent", after: "Mine again" },
      { before: "Thanks for staying", after: "Agent" },
      { before: null, after: "Thanks for staying" },
    ]);
  });

  test("a save after a few quiet minutes, or after a publish, starts a new entry", async () => {
    const acme = await api.createWorkspace("Acme");
    await ok(
      acme.put("/v1/templates/booking.confirmed", { schema: { type: "object" }, sample: {} }),
    );
    const subject = "/v1/templates/booking.confirmed/slots/subject/en-US";
    await ok(acme.put("/v1/templates/booking.confirmed/slots/body/en-US", { value: "<p>Hi</p>" }));
    // A minute from now, so the Workspace's own entries (at the real time) come first.
    const start = Date.now() + 60_000;
    const minute = (n: number) => new Date(start + n * 60_000);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(minute(0));
      await ok(acme.owner.put(subject, { value: "Booked" }));
      vi.setSystemTime(minute(3));
      await ok(acme.owner.put(subject, { value: "Booking confirmed" }));
      vi.setSystemTime(minute(9));
      await ok(acme.owner.put(subject, { value: "Your booking" }));
      await ok(acme.owner.post("/v1/publish"));
      vi.setSystemTime(minute(10));
      await ok(acme.owner.put(subject, { value: "Your booking is confirmed" }));
    } finally {
      vi.useRealTimers();
    }

    const edits = (await auditLog(acme)).filter((event) => event.path === subject);
    expect(edits.map(({ at, change }) => ({ at, change }))).toEqual([
      {
        at: minute(10).toISOString(),
        change: { before: "Your booking", after: "Your booking is confirmed" },
      },
      {
        at: minute(9).toISOString(),
        change: { before: "Booking confirmed", after: "Your booking" },
      },
      { at: minute(3).toISOString(), change: { before: null, after: "Booking confirmed" } },
    ]);
  });

  test("a Layout write records the MJML before and after", async () => {
    const acme = await api.createWorkspace("Acme");
    const before = (await (await acme.get("/v1/layout")).json()) as { mjml: string };
    const mjml = "<mjml><mj-body><mj-text>{{ slot.body }}</mj-text></mj-body></mjml>";
    await ok(acme.put("/v1/layout", { mjml }));

    const [written] = await auditLog(acme);
    expect(written).toMatchObject({
      path: "/v1/layout",
      change: { before: before.mjml, after: mjml },
    });
  });

  test("other writes record their body, and no key secret ever reaches the log", async () => {
    const acme = await api.createWorkspace("Acme");
    const created = await acme.owner.post("/v1/keys", { kind: "developer", name: "agent" });
    const { keyId, key } = (await created.json()) as { keyId: string; key: string };
    const rotated = await acme.owner.post(`/v1/keys/${keyId}/rotate`);
    const { key: rotatedKey } = (await rotated.json()) as { key: string };
    await ok(acme.owner.patch("/v1/workspace", { name: "Acme Stays" }));

    const events = await auditLog(acme);
    expect(events[0]).toMatchObject({
      path: "/v1/workspace",
      body: { name: "Acme Stays" },
      change: null,
    });
    expect(events[2]).toMatchObject({
      path: "/v1/keys",
      body: { kind: "developer", name: "agent" },
    });
    const log = JSON.stringify(events);
    expect(log).not.toContain(key);
    expect(log).not.toContain(rotatedKey);
    expect(log).not.toContain(acme.apiKey);
  });

  test("the log filters to agents (CLI keys) or to people (signed in)", async () => {
    const acme = await api.createWorkspace("Acme");
    await ok(acme.put("/v1/theme/footer", { value: "By the agent" }));
    await ok(acme.owner.put("/v1/theme/textColor", { value: "#333333" }));

    const byAgents = await auditLog(acme, "?by=agent");
    expect(byAgents.map((e) => e.path)).toEqual(["/v1/theme/footer"]);
    expect(byAgents.every((e) => e.keyId !== null)).toBe(true);

    const byPeople = await auditLog(acme, "?by=person");
    expect(byPeople.map((e) => e.path)).toContain("/v1/theme/textColor");
    expect(byPeople.every((e) => e.keyId === null)).toBe(true);
  });
});

describe("audit log: what each write did, in plain words", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("emails: made, changed, designed, published and deleted, each by its name", async () => {
    const acme = await api.createWorkspace("Acme");
    const owner = acme.owner;
    const text = (slot: string) => textPath("welcome", slot);
    // New email, in the editor; then an agent's push of an email of its own, twice.
    await ok(
      owner.put("/v1/templates/welcome", {
        name: "Welcome",
        source: "editor",
        schema: { type: "object", properties: {} },
        sample: {},
      }),
    );
    await ok(
      acme.put("/v1/templates/booking.confirmed", { schema: { type: "object" }, sample: {} }),
    );
    await ok(
      acme.put("/v1/templates/booking.confirmed", {
        schema: { type: "object", properties: { firstName: { type: "string" } } },
        sample: { firstName: "Ada" },
      }),
    );
    await ok(acme.put(textPath("booking.confirmed", "subject"), { value: "Booked" }));
    await ok(acme.put(textPath("booking.confirmed", "body"), { value: "<p>See you soon</p>" }));
    await ok(owner.put(text("subject"), { value: "Hello there" }));
    await ok(owner.put(text("preheader"), { value: "A line" }));
    await ok(
      owner.put("/v1/templates/welcome/body-design", {
        design: { version: 1, elements: [{ id: "el_hello", type: "text" }] },
      }),
    );
    await ok(owner.put(text("el_hello.text"), { value: "<p>Hi <b>there</b></p>" }));
    await ok(owner.put("/v1/templates/welcome/name", { name: "Warm welcome" }));
    await ok(owner.put("/v1/templates/welcome/critical", { critical: true }));
    await ok(owner.post("/v1/publish", { only: { templates: ["welcome"] } }));
    await ok(owner.put(text("subject"), { value: "Hello again" }));
    await ok(owner.post("/v1/templates/welcome/discard"));
    await ok(owner.post("/v1/publish"));
    await ok(owner.delete("/v1/templates/welcome"));

    expect(await sentences(acme, 16)).toEqual([
      "Created the email Warm welcome",
      "Created the email Booking confirmed",
      "Changed Booking confirmed's fields",
      "Changed Booking confirmed's subject",
      "Changed Booking confirmed's text",
      "Changed Warm welcome's subject",
      "Changed Warm welcome's preview text",
      "Changed Warm welcome's design",
      "Changed Warm welcome's text",
      "Renamed Warm welcome",
      "Made Warm welcome an email only people publish",
      "Published Warm welcome",
      "Changed Warm welcome's subject",
      "Discarded the changes to Warm welcome",
      "Published every change",
      // Deleted, it keeps the last name the log saw it given.
      "Deleted the email Warm welcome",
    ]);
    // No sentence shows a path, an element's ID or a developer's word.
    for (const { summary } of await auditLog(acme)) {
      expect(summary).not.toMatch(/el_|\/v1|Slot|Template|CLI|booking\.confirmed/);
    }
  });

  test("a text in another language is said by the language's name, never its code", async () => {
    const acme = await api.createWorkspace("Acme");
    const { owner } = acme;
    await ok(
      owner.put("/v1/templates/welcome", {
        name: "Welcome",
        source: "editor",
        schema: { type: "object", properties: {} },
        sample: {},
      }),
    );
    await ok(owner.put("/v1/templates/welcome/slots/subject/en-US", { value: "Hello" }));
    await ok(owner.put("/v1/templates/welcome/slots/subject/fr", { value: "Bonjour" }));
    await ok(owner.put("/v1/templates/welcome/slots/preheader/fr-CA", { value: "Une ligne" }));
    await ok(owner.delete("/v1/templates/welcome/slots/subject/fr"));

    expect(await sentences(acme, 4)).toEqual([
      "Changed Welcome's subject",
      "Changed Welcome's subject (French)",
      "Changed Welcome's preview text (French (Canada))",
      "Cleared Welcome's subject (French)",
    ]);
  });

  test("the Brand, the details, people, keys, settings and sections", async () => {
    const acme = await api.createWorkspace("Acme");
    const owner = acme.owner;
    await ok(owner.put("/v1/theme/primaryColor", { value: "#112233" }));
    await ok(owner.delete("/v1/theme/primaryColor"));
    await ok(owner.put("/v1/theme/logoUrl", { value: "https://example.com/logo.png" }));
    await ok(owner.patch("/v1/details", { values: { phone: "+1 555 0100" } }));
    await ok(owner.patch("/v1/workspace", { name: "Acme Stays" }));
    await ok(owner.post("/v1/keys", { kind: "send", name: "production" }));
    const made = await ok(owner.post("/v1/keys", { kind: "developer", name: "claude" }));
    const { keyId } = (await made.json()) as { keyId: string };
    const rotated = await ok(owner.post(`/v1/keys/${keyId}/rotate`));
    await ok(owner.delete(`/v1/keys/${((await rotated.json()) as { keyId: string }).keyId}`));
    await ok(owner.post("/v1/invitations", { email: "ana@example.com", role: "editor" }));
    await ok(owner.patch("/v1/settings", { agentsMayPublish: true }));
    await ok(
      owner.post("/v1/sections", {
        name: "My footer",
        content: {
          design: { version: 1, elements: [{ id: "el_footer", type: "text" }] },
          texts: { "el_footer.text": { "en-US": "<p>Thanks</p>" } },
        },
      }),
    );

    expect(await sentences(acme, 12)).toEqual([
      "Changed the Brand's primary colour",
      "Removed the Brand's primary colour",
      "Changed the Brand's logo",
      "Changed the workspace's fields",
      "Renamed the workspace to Acme Stays",
      "Made a send key, production",
      "Made a developer key, claude",
      "Replaced a key with a new one",
      "Deleted a key",
      "Invited ana@example.com as an Editor",
      "Let AI assistants and scripts publish",
      "Saved the section My footer",
    ]);
  });

  test("an agent's request to publish, and a Manager's answer", async () => {
    const acme = await api.createWorkspace("Acme");
    const welcome = { name: "Welcome", schema: { type: "object" }, sample: {} };
    await ok(acme.put("/v1/templates/welcome", welcome));
    await ok(acme.put("/v1/templates/welcome/slots/subject/en-US", { value: "Hi" }));
    await ok(acme.put("/v1/templates/welcome/slots/body/en-US", { value: "<p>Hello</p>" }));
    const asked = await ok(acme.post("/v1/publish-requests", { only: { templates: ["welcome"] } }));
    const { requestId } = (await asked.json()) as { requestId: string };
    await ok(acme.owner.post(`/v1/publish-requests/${requestId}/reject`, {}));

    expect(await sentences(acme, 3)).toEqual([
      "Changed Welcome's text",
      "Asked to publish Welcome",
      "Turned down a request to publish",
    ]);
  });
});

describe("the Account's audit log", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  interface AccountAuditEvent {
    userId: string | null;
    keyId: string | null;
    method: string;
    path: string;
    body: Record<string, unknown> | null;
    summary: string;
  }

  test("an Owner's or Admin's writes to the Account are recorded, in plain words", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const owner = maple.owner.in("");
    const account = `/v1/accounts/${maple.accountId}`;
    const manager = await maple.addMember("manager");
    const { people } = (await (await ok(owner.get(`${account}/people`))).json()) as {
      people: { userId: string; email: string }[];
    };
    const managerId = people.find((p) => p.email === manager.email)!.userId;
    const ownerId = people.find((p) => p.email === maple.owner.email)!.userId;

    const key = (await (
      await ok(owner.post(`${account}/keys`, { kind: "send", mode: "live", name: "platform" }))
    ).json()) as { keyId: string; key: string };
    await ok(owner.patch(`${account}/people/${managerId}`, { accountRole: "admin" }));
    await ok(owner.patch(`${account}/sending`, { method: "app" }));
    await ok(owner.put(`${account}/theme/primaryColor`, { value: "#0a7d5c" }));
    const common = (await (
      await ok(
        owner.post(`${account}/common-templates`, {
          name: "Booking confirmed",
          starter: "welcome",
        }),
      )
    ).json()) as { id: string };
    await ok(owner.post(`${account}/common-templates/${common.id}/publish`));
    await api.jobsDone();
    await ok(owner.delete(`${account}/keys/${key.keyId}`));

    const response = await ok(owner.get(`${account}/audit`));
    const { events } = (await response.json()) as { events: AccountAuditEvent[] };
    expect(events.map((event) => event.summary).toReversed()).toEqual([
      // The harness made it as a person does.
      "Made the workspace Maple Court",
      // An invitation is in the Account's log too.
      `Invited ${manager.email} to Maple Court as a Manager`,
      "Made a send key, platform",
      `Made ${manager.email} an Admin`,
      "Changed how the account's workspaces send",
      "Changed the account brand's primary colour",
      "Made the common email Booking confirmed",
      "Published the common email Booking confirmed",
      "Deleted a key",
    ]);
    expect(events.every((event) => event.userId === ownerId && event.keyId === null)).toBe(true);
    expect(JSON.stringify(events)).not.toContain(key.key);

    // None of it is in a Workspace's log, and only the Account's Owners and Admins read it.
    const workspaceLog = await auditLog(maple);
    expect(workspaceLog.some((event) => event.path.startsWith("/v1/accounts/"))).toBe(false);
    const editor = await maple.addMember("editor");
    expect((await editor.in("").get(`${account}/audit`)).status).toBe(404);
    expect((await manager.in("").get(`${account}/audit`)).status).toBe(200);
  });

  test("it says what changed in a common email, its locks, cancelled invitations and a rename", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const owner = maple.owner.in("");
    const account = `/v1/accounts/${maple.accountId}`;
    const base = `${account}/common-templates`;
    const common = (await (
      await ok(owner.post(base, { name: "Booking confirmed", starter: "welcome" }))
    ).json()) as { id: string; draft: { design: unknown } };
    await ok(owner.put(`${base}/${common.id}/texts/subject`, { value: "Booked!" }));
    await ok(owner.put(`${base}/${common.id}/texts/preheader`, { value: "See you soon" }));
    await ok(owner.put(`${base}/${common.id}/texts/el_title.text`, { value: "Hello" }));
    await ok(owner.put(`${base}/${common.id}/design`, { design: common.draft.design }));
    await ok(owner.put(`${base}/${common.id}/locks/el_footer`, {}));
    await ok(owner.delete(`${base}/${common.id}/locks/el_footer`));
    await ok(owner.put(`${base}/${common.id}/targets`, { all: false, workspaces: [] }));
    await ok(owner.put(`${base}/${common.id}/name`, { name: "Your booking" }));
    const invited = (await (
      await ok(
        maple.owner.post("/v1/invitations", { email: "bob@riverside.example", role: "editor" }),
      )
    ).json()) as { invitationId: string };
    await ok(
      maple.owner.post("/v1/invitations", {
        email: "ann@riverside.example",
        role: "manager",
        accountRole: "admin",
      }),
    );
    const resent = (await (
      await ok(maple.owner.post(`/v1/invitations/${invited.invitationId}/resend`))
    ).json()) as { invitationId: string };
    await ok(maple.owner.delete(`/v1/invitations/${resent.invitationId}`));
    await ok(owner.patch(account, { name: "Maple Group" }));
    const inWorkspace = (await (await ok(maple.owner.get("/v1/audit"))).json()) as {
      events: { summary: string }[];
    };
    expect(inWorkspace.events.map((event) => event.summary)).toContain("Sent an invitation again");

    const { events } = (await (await ok(owner.get(`${account}/audit`))).json()) as {
      events: AccountAuditEvent[];
    };
    expect(events.map((event) => event.summary).toReversed()).toEqual([
      "Made the workspace Maple Court",
      "Made the common email Booking confirmed",
      "Changed the subject of the common email Your booking",
      "Changed the preview text of the common email Your booking",
      "Changed the words of the common email Your booking",
      "Changed the blocks of the common email Your booking",
      "Locked a block of the common email Your booking, so workspaces can't change it",
      "Unlocked a block of the common email Your booking",
      "Changed which workspaces get the common email Your booking",
      "Renamed a common email to Your booking",
      "Invited bob@riverside.example to Maple Court as an Editor",
      "Invited ann@riverside.example to Maple Court as an account admin",
      "Sent an invitation to Maple Court again",
      "Cancelled an invitation to Maple Court",
      "Renamed the account to Maple Group",
    ]);
  });

  test("only its Owners rename the Account", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const account = `/v1/accounts/${maple.accountId}`;
    const renamed = await ok(maple.owner.in("").patch(account, { name: "  Maple Group " }));
    expect(await renamed.json()).toMatchObject({ name: "Maple Group", role: "owner" });
    const listed = (await (await ok(maple.owner.in("").get("/v1/accounts"))).json()) as {
      accounts: { accountId: string; name: string }[];
    };
    expect(listed.accounts.find((a) => a.accountId === maple.accountId)?.name).toBe("Maple Group");
    expect((await maple.owner.in("").patch(account, { name: "" })).status).toBe(400);
    // An Admin isn't an Owner; a Workspace's Manager isn't the Account's.
    const manager = await maple.addMember("manager");
    expect((await manager.in("").patch(account, { name: "Mine" })).status).toBe(404);
  });

  test("a Workspace made with an Account key is its person's, with the key", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const account = `/v1/accounts/${maple.accountId}`;
    const made = (await (
      await ok(maple.owner.in("").post(`${account}/keys`, { kind: "developer", name: "platform" }))
    ).json()) as { keyId: string; key: string };
    await ok(maple.withKey(made.key).post("/v1/workspaces", { name: "Harbor Lodge" }));

    const { events } = (await (await ok(maple.owner.in("").get(`${account}/audit`))).json()) as {
      events: AccountAuditEvent[];
    };
    expect(events[0]).toMatchObject({
      keyId: made.keyId,
      method: "POST",
      path: "/v1/workspaces",
      summary: "Made the workspace Harbor Lodge",
    });
  });
});
