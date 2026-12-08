import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createMemoryOutbox, MailError } from "../src/mail/mail.ts";
import {
  BASE_URL,
  createTestApi,
  TEST_SEND_FROM,
  testEmail,
  type Caller,
  type TestApi,
  type WorkspaceSession,
} from "./harness.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));

interface VersionCheckLike {
  check: string;
  level: string;
  unsafe?: boolean;
  message: string;
}

interface TestAddress {
  addressId: string;
  email: string;
  verified: boolean;
}

/** Designs holding an address that could harm whoever opens the email (docs/adr/0092). */
const hostileText = (html: string) => ({
  elements: [{ id: "el_words", type: "text" }],
  slots: { "el_words.text": html },
});
const hostileButton = (url: string) => ({
  elements: [{ id: "el_go", type: "button", url }],
  slots: { "el_go.label": "Book now" },
});
const hostileImage = (src: string) => ({
  elements: [{ id: "el_room", type: "image", src }],
  slots: { "el_room.alt": "A room" },
});
const hostileBox = (backgroundImage: string) => ({
  elements: [
    {
      id: "el_box",
      type: "section",
      style: { backgroundImage },
      children: [{ id: "el_words", type: "text" }],
    },
  ],
  slots: { "el_words.text": "<p>Hi</p>" },
});
const hostileShownOnlySometimes = (element: Record<string, unknown>) => ({
  elements: [
    {
      id: "el_if",
      type: "conditional",
      condition: { variable: "reference", equals: "VIP" },
      children: [element],
    },
    { id: "el_words", type: "text" },
  ],
  slots: { "el_words.text": "<p>Hi</p>", "el_go.label": "Go", "el_room.alt": "A room" },
});
const hostile: [string, { elements: unknown[]; slots: Record<string, string> }][] = [
  ["a text link that runs a script", hostileText('<p><a href="javascript:alert(1)">Book</a></p>')],
  ["a text link in capitals", hostileText('<p><a href="JaVaScRiPt:alert(1)">Book</a></p>')],
  ["a text link split by a tab", hostileText('<p><a href="java&#9;script:alert(1)">Book</a></p>')],
  [
    "a text link that is a page of its own",
    hostileText('<p><a href="data:text/html,<b>x</b>">Book</a></p>'),
  ],
  ["a text link that runs VBScript", hostileText('<p><a href="vbscript:msgbox(1)">Book</a></p>')],
  ["a button that runs a script", hostileButton("javascript:alert(1)")],
  ["a button that is a page of its own", hostileButton("data:text/html,<script>alert(1)</script>")],
  ["an image from an address that isn't secure", hostileImage("http://cdn.example/room.jpg")],
  ["an image that is a script", hostileImage("javascript:alert(1)")],
  [
    "a background image whose address ends its CSS",
    hostileBox("https://cdn.example/a.png');background:url('https://evil.example/x.png"),
  ],
  ["a background image that isn't secure", hostileBox("http://cdn.example/a.png")],
  [
    "a button that runs a script, shown only sometimes",
    hostileShownOnlySometimes({ id: "el_go", type: "button", url: "javascript:alert(1)" }),
  ],
  [
    "an image that isn't secure, shown only sometimes",
    hostileShownOnlySometimes({ id: "el_room", type: "image", src: "http://cdn.example/room.jpg" }),
  ],
];

/** A Workspace with `booking.confirmed` pushed and drafted so it renders. */
async function workspaceWithTemplate(api: TestApi): Promise<WorkspaceSession> {
  const workspace = await api.createWorkspace("Acme");
  const quiet = { write: () => true };
  const exitCode = await runCli(["push", "--file", templatesFile], {
    env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
    fetch: api.fetch,
    stdout: quiet,
    stderr: quiet,
  });
  expect(exitCode).toBe(0);
  for (const [slot, value] of Object.entries({
    subject: "Booking {{ reference }} is confirmed",
    body: "<p>Hi {{ firstName }}</p>",
  })) {
    const response = await workspace.put(`/v1/templates/booking.confirmed/slots/${slot}/en-US`, {
      value,
    });
    expect(response.status).toBe(200);
  }
  return workspace;
}

/** The confirmation link in the latest email to `email`. */
function confirmationLink(api: TestApi, email: string): string {
  const mail = api.outbox.findLast((m) => m.to === email && /confirm/i.test(m.subject));
  const link = mail?.text.match(/https?:\/\/\S+/)?.[0];
  if (!link) throw new Error(`No confirmation link was sent to ${email}`);
  return link;
}

async function addAddress(as: Caller, email: string): Promise<TestAddress> {
  const response = await as.post("/v1/test-addresses", { email });
  expect(response.status).toBe(201);
  return (await response.json()) as TestAddress;
}

/** Opens the link, then presses its Confirm button (a POST to the same URL). */
async function confirm(api: TestApi, link: string): Promise<Response> {
  const page = await api.fetch(link);
  expect(page.status).toBe(200);
  expect(await page.text()).toContain("<form");
  return api.fetch(link, { method: "POST" });
}

async function addVerifiedAddress(api: TestApi, as: Caller, email: string): Promise<TestAddress> {
  const address = await addAddress(as, email);
  expect((await confirm(api, confirmationLink(api, email))).status).toBe(200);
  return { ...address, verified: true };
}

async function listAddresses(as: Caller): Promise<TestAddress[]> {
  const response = await as.get("/v1/test-addresses");
  expect(response.status).toBe(200);
  return ((await response.json()) as { addresses: TestAddress[] }).addresses;
}

describe("test addresses", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("a member's new test address stays unverified until the link emailed to it is confirmed", async () => {
    const workspace = await api.createWorkspace("Acme");
    const email = testEmail("inbox");

    const added = await addAddress(workspace, email);

    expect(added).toMatchObject({ email, verified: false });
    expect(await listAddresses(workspace)).toMatchObject([{ email, verified: false }]);

    const confirmed = await confirm(api, confirmationLink(api, email));

    expect(confirmed.status).toBe(200);
    expect(await confirmed.text()).toContain(email);
    expect(await listAddresses(workspace)).toMatchObject([
      { addressId: added.addressId, email, verified: true },
    ]);
  });

  test("opening the link doesn't confirm the address; only pressing Confirm does", async () => {
    const workspace = await api.createWorkspace("Acme");
    const email = testEmail("inbox");
    await addAddress(workspace, email);
    const link = confirmationLink(api, email);

    // A mail scanner following the link sees the page, nothing more.
    expect((await api.fetch(link)).status).toBe(200);
    expect((await api.fetch(link)).status).toBe(200);

    expect(await listAddresses(workspace)).toMatchObject([{ email, verified: false }]);
  });

  test("a confirmation link works once, and not with a wrong token", async () => {
    const workspace = await api.createWorkspace("Acme");
    const email = testEmail("inbox");
    await addAddress(workspace, email);
    const link = confirmationLink(api, email);
    const forged = link.replace(/token=[^&]+/, `token=${"A".repeat(43)}`);

    expect((await api.fetch(forged, { method: "POST" })).status).toBe(400);
    expect((await api.fetch(link, { method: "POST" })).status).toBe(200);
    expect((await api.fetch(link, { method: "POST" })).status).toBe(400);
  });

  test("the confirm, confirmed and expired pages are self-contained Livery pages: inline styles, no scripts or outside assets", async () => {
    const workspace = await api.createWorkspace("Acme");
    const email = testEmail("inbox");
    await addAddress(workspace, email);
    const link = confirmationLink(api, email);

    const pages = {
      confirm: await (await api.fetch(link)).text(),
      confirmed: await (await api.fetch(link, { method: "POST" })).text(),
      expired: await (await api.fetch(link)).text(),
    };

    expect(pages.confirm).toContain("Confirm your test address");
    expect(pages.confirmed).toContain("can now receive Livery test emails");
    expect(pages.expired).toContain("This link doesn't work");
    for (const [name, page] of Object.entries(pages)) {
      expect({ name, page }).toEqual({
        name,
        page: expect.stringContaining(
          '<meta name="viewport" content="width=device-width, initial-scale=1"',
        ),
      });
      expect(page).toMatch(/<style>[^<]*font-family:\s*system-ui/);
      expect(page).toMatch(/<[^>]*class="wordmark"[^>]*>Livery</);
      expect(page).not.toMatch(/<script|<link|<img|src=|url\(|@import/i);
    }
  });

  test("addresses are each member's own: another member neither sees nor removes them", async () => {
    const workspace = await api.createWorkspace("Acme");
    const editor = await workspace.addMember("editor");
    const address = await addAddress(workspace, testEmail("owner-inbox"));

    expect(await listAddresses(editor)).toEqual([]);
    expect((await editor.delete(`/v1/test-addresses/${address.addressId}`)).status).toBe(404);
    expect((await workspace.delete(`/v1/test-addresses/${address.addressId}`)).status).toBe(204);
    expect(await listAddresses(workspace)).toEqual([]);
  });

  test("adding one address takes one email address, not a list", async () => {
    const workspace = await api.createWorkspace("Acme");
    const sentBefore = api.outbox.length;

    for (const email of [
      ["a@example.test", "b@example.test"],
      "a@example.test, b@example.test",
      "Ada <a@example.test>",
      "a@example.test\r\nBcc: b@example.test",
    ]) {
      const response = await workspace.post("/v1/test-addresses", { email });
      expect({ email, status: response.status }).toEqual({ email, status: 400 });
    }
    expect(api.outbox.length).toBe(sentBefore);
  });
});

describe("test sends", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("sends the current draft to a confirmed address, under the Workspace's name at Livery's test address, with the subject marked as a test", async () => {
    const workspace = await workspaceWithTemplate(api);
    const email = testEmail("inbox");
    await addVerifiedAddress(api, workspace, email);

    const response = await workspace.post("/v1/test-sends", {
      template: "booking.confirmed",
      to: email,
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      to: email,
      subject: "[Test] Booking B-1042 is confirmed",
      locale: "en-US",
    });
    const sent = api.testSends.findLast((mail) => mail.to === email);
    // From the name Send test shows (here the Workspace's: its Brand names no sender), at
    // Livery's test address.
    expect(sent).toMatchObject({
      from: `"Acme" <${TEST_SEND_FROM.replace(/^.*<|>$/g, "")}>`,
      to: email,
      subject: "[Test] Booking B-1042 is confirmed",
    });
    expect(sent?.html).toContain("Hi Ada");
    expect(sent?.text).toContain("Hi Ada");
  });

  test("a test send is a row of the Sent log, marked as a test send, not in the Test inbox", async () => {
    const workspace = await workspaceWithTemplate(api);
    const email = testEmail("inbox");
    await addVerifiedAddress(api, workspace, email);
    const sent = await workspace.post("/v1/test-sends", {
      template: "booking.confirmed",
      to: email,
    });
    expect(sent.status).toBe(201);

    const log = (await (await workspace.owner.get("/v1/sent")).json()) as {
      emails: Record<string, unknown>[];
    };
    expect(log.emails).toEqual([
      expect.objectContaining({
        email: "booking.confirmed",
        to: email,
        subject: "[Test] Booking B-1042 is confirmed",
        status: "sent",
        test: false,
        testSend: true,
        method: null,
        version: null,
      }),
    ]);
    const inbox = (await (await workspace.owner.get("/v1/sent?test=true")).json()) as {
      emails: unknown[];
    };
    expect(inbox.emails).toEqual([]);
  });

  test("never sends to an address that isn't confirmed, or isn't the sender's own", async () => {
    const workspace = await workspaceWithTemplate(api);
    const editor = await workspace.addMember("editor");
    const pending = testEmail("pending");
    await addAddress(workspace, pending);
    const editorsOwn = testEmail("editor-inbox");
    await addVerifiedAddress(api, editor, editorsOwn);
    const sentBefore = api.testSends.length;

    for (const to of [pending, editorsOwn, testEmail("stranger")]) {
      const response = await workspace.post("/v1/test-sends", {
        template: "booking.confirmed",
        to,
      });
      expect({ to, status: response.status }).toEqual({ to, status: 403 });
      const { error } = (await response.json()) as { error: { code: string; message: string } };
      expect(error.code).toBe("address_not_verified");
      // Agents read this too, and only a person adds and confirms test addresses.
      expect(error.message).toContain("a person opens Send test in Livery");
      expect(error.message).not.toMatch(/dashboard|Test addresses/);
      expect(error.message).not.toContain("/v1/");
    }
    expect(api.testSends.length).toBe(sentBefore);
  });

  test("sends to the member's own sign-in email at once, with no test address to add or confirm", async () => {
    const workspace = await workspaceWithTemplate(api);
    const { owner } = workspace;
    const mailBefore = api.outbox.length;

    const signedIn = await owner.post("/v1/test-sends", {
      template: "booking.confirmed",
      to: owner.email.toUpperCase(),
    });
    // Their developer key acts as them, so an agent may send to its human's sign-in email too.
    const withKey = await sendTo(workspace, owner.email);

    expect(signedIn.status).toBe(201);
    expect(await signedIn.json()).toMatchObject({
      to: owner.email,
      subject: "[Test] Booking B-1042 is confirmed",
    });
    expect(withKey.status).toBe(201);
    expect(api.testSends.filter((mail) => mail.to === owner.email)).toHaveLength(2);
    // No confirmation email, and no test address made for it.
    expect(api.outbox.length).toBe(mailBefore);
    expect(await listAddresses(owner)).toEqual([]);
  });

  test("a test goes to the other people of the Workspace, with nothing more to confirm", async () => {
    const workspace = await workspaceWithTemplate(api);
    const editor = await workspace.addMember("editor");
    const sentBefore = api.testSends.length;

    const toEditor = await workspace.owner.post("/v1/test-sends", {
      template: "booking.confirmed",
      to: editor.email.toUpperCase(),
    });
    const toOwner = await editor.post("/v1/test-sends", {
      template: "booking.confirmed",
      to: workspace.owner.email,
    });

    expect(toEditor.status).toBe(201);
    expect(toOwner.status).toBe(201);
    expect(api.testSends.slice(sentBefore).map((mail) => mail.to)).toEqual([
      editor.email,
      workspace.owner.email,
    ]);
    // Where tests can go lists them, without the person asking.
    const listed = (await (await workspace.owner.get("/v1/test-addresses")).json()) as {
      people: { email: string }[];
    };
    expect(listed.people.map((person) => person.email)).toEqual([editor.email]);
    // Someone of another Workspace isn't one of its people.
    const other = await workspaceWithTemplate(api);
    const outsider = await workspace.owner.post("/v1/test-sends", {
      template: "booking.confirmed",
      to: other.owner.email,
    });
    expect(outsider.status).toBe(403);
    expect(((await outsider.json()) as { error: { code: string } }).error.code).toBe(
      "address_not_verified",
    );
  });

  test("a person of the Workspace whose sign-in email isn't proven gets no test from the others", async () => {
    // A password sign-up proves nothing about the address (docs/adr/0071): the Workspace it made
    // could be a stranger's address in disguise.
    const email = testEmail("unproven");
    const signedUp = await api.signUp(email);
    const listed = await signedUp.get("/v1/workspaces");
    const [own] = ((await listed.json()) as { workspaces: { workspaceId: string }[] }).workspaces;
    const owner = signedUp.in(own!.workspaceId);
    const welcome = { schema: { type: "object", properties: {} }, sample: {}, source: "editor" };
    expect(
      (await owner.put("/v1/templates/welcome", { ...welcome, starter: "welcome" })).status,
    ).toBe(200);
    const invitee = testEmail("invitee");
    const invited = await owner.post("/v1/invitations", { email: invitee, role: "editor" });
    const { invitationId } = (await invited.json()) as { invitationId: string };
    const joined = await api.signInWithMagicLink(invitee);
    expect((await joined.post(`/v1/invitations/${invitationId}/accept`)).status).toBe(200);

    const refused = await sendWelcome(joined.in(own!.workspaceId), email);

    expect(refused.status).toBe(403);
    // So they aren't offered either.
    const offered = (await (
      await joined.in(own!.workspaceId).get("/v1/test-addresses")
    ).json()) as { people: { email: string }[] };
    expect(offered.people).toEqual([]);
  });

  test("a sign-in email goes only once it's proven by an emailed link; a confirmed test address goes before", async () => {
    // A password sign-up proves nothing about the address (docs/adr/0071).
    const email = testEmail("pat");
    const signedUp = await api.signUp(email);
    const listed = await signedUp.get("/v1/workspaces");
    const [own] = ((await listed.json()) as { workspaces: { workspaceId: string }[] }).workspaces;
    const pat = signedUp.in(own!.workspaceId);
    const welcome = { schema: { type: "object", properties: {} }, sample: {}, source: "editor" };
    expect(
      (await pat.put("/v1/templates/welcome", { ...welcome, starter: "welcome" })).status,
    ).toBe(200);
    const sentBefore = api.testSends.length;

    const unproven = await sendWelcome(pat, email);

    expect(unproven.status).toBe(403);
    const { error } = (await unproven.json()) as { error: { code: string; message: string } };
    expect(error.code).toBe("email_not_verified");
    // Agents read this too: it says what a person does, in plain words.
    expect(error.message).toContain("Send test");
    expect(error.message).not.toContain("/v1/");
    expect(api.testSends.length).toBe(sentBefore);

    // A test address they confirmed is theirs already (docs/adr/0021).
    const inbox = testEmail("inbox");
    await addVerifiedAddress(api, pat, inbox);
    expect((await sendWelcome(pat, inbox)).status).toBe(201);

    // The emailed sign-in link proves the sign-in email.
    const proven = (await api.signInWithMagicLink(email)).in(own!.workspaceId);
    const sent = await sendWelcome(proven, email);
    expect(sent.status).toBe(201);
    expect(api.testSends.at(-1)).toMatchObject({ to: email });
  });

  test("there is no way to send to a list: arrays, several addresses and extra recipients are refused", async () => {
    const workspace = await workspaceWithTemplate(api);
    const email = testEmail("inbox");
    await addVerifiedAddress(api, workspace, email);
    const other = testEmail("other");
    const sentBefore = api.testSends.length;

    for (const body of [
      { to: [email, other] },
      { to: `${email}, ${other}` },
      { to: `${email};${other}` },
      { to: email, cc: [other] },
      { to: email, bcc: other },
      { to: email, recipients: [other] },
    ]) {
      const response = await workspace.post("/v1/test-sends", {
        template: "booking.confirmed",
        ...body,
      });
      expect({ body, status: response.status }).toEqual({ body, status: 400 });
    }
    expect(api.testSends.length).toBe(sentBefore);
  });

  test("an SDK key can't send tests", async () => {
    const workspace = await workspaceWithTemplate(api);
    const email = testEmail("inbox");
    await addVerifiedAddress(api, workspace, email);
    const sdk = workspace.withKey(await workspace.owner.createKey("send"));

    const response = await sdk.post("/v1/test-sends", { template: "booking.confirmed", to: email });

    expect(response.status).toBe(403);
  });

  test("a draft with problems that only hold a publish back is sent, and the test says what they are", async () => {
    const workspace = await workspaceWithTemplate(api);
    const email = testEmail("inbox");
    await addVerifiedAddress(api, workspace, email);
    const designed = await workspace.put("/v1/templates/booking.confirmed/body-design", {
      design: {
        version: 1,
        elements: [
          { id: "el_words", type: "text" },
          { id: "el_room", type: "image", src: "https://cdn.stayline.example/room.jpg" },
        ],
      },
    });
    expect(designed.status).toBe(200);
    const written = await workspace.put(
      "/v1/templates/booking.confirmed/slots/el_words.text/en-US",
      { value: "<p>Hi {{ firstName }}</p>" },
    );
    expect(written.status).toBe(200);
    // A publish refuses it: the image has no description.
    expect((await workspace.owner.post("/v1/publish")).status).toBe(422);

    const response = await workspace.post("/v1/test-sends", {
      template: "booking.confirmed",
      to: email,
    });

    expect(response.status).toBe(201);
    const sent = (await response.json()) as { checks: { level: string }[] };
    expect(sent.checks.filter((check) => check.level === "error")).toEqual([
      expect.objectContaining({
        check: "alt_text",
        template: "booking.confirmed",
        element: "el_room",
      }),
    ]);
    const mail = api.testSends.findLast((m) => m.to === email);
    expect(mail?.html).toContain("Hi Ada");
    expect(mail?.html).toContain("https://cdn.stayline.example/room.jpg");
  });

  test("a draft that reads a detail its example lacks is sent with it blank, and the test says so", async () => {
    const workspace = await workspaceWithTemplate(api);
    const email = testEmail("inbox");
    await addVerifiedAddress(api, workspace, email);
    const broken = await workspace.put("/v1/templates/booking.confirmed/slots/body/en-US", {
      value: "<p>Hi {{ nobody }}</p>",
    });
    expect(broken.status).toBe(200);

    const response = await workspace.post("/v1/test-sends", {
      template: "booking.confirmed",
      to: email,
    });

    expect(response.status).toBe(201);
    const sent = (await response.json()) as { checks: object[] };
    expect(sent.checks).toContainEqual(
      expect.objectContaining({ check: "render", level: "error" }),
    );
    expect(api.testSends.findLast((m) => m.to === email)?.html).toContain("Hi ");
  });

  test("a clean draft's test has no problems to report", async () => {
    const workspace = await workspaceWithTemplate(api);
    const email = testEmail("inbox");
    await addVerifiedAddress(api, workspace, email);

    const response = await workspace.post("/v1/test-sends", {
      template: "booking.confirmed",
      to: email,
    });

    expect(response.status).toBe(201);
    const sent = (await response.json()) as { checks: { level: string }[] };
    expect(sent.checks.filter((check) => check.level === "error")).toEqual([]);
  });

  test("a draft that can't be made into an email isn't sent: a plain sentence, and the problems", async () => {
    const workspace = await workspaceWithTemplate(api);
    const email = testEmail("inbox");
    await addVerifiedAddress(api, workspace, email);
    const broken = await workspace.put("/v1/templates/booking.confirmed/slots/body/en-US", {
      value: "<p>Hi {{ firstName </p>",
    });
    expect(broken.status).toBe(200);

    const response = await workspace.post("/v1/test-sends", {
      template: "booking.confirmed",
      to: email,
    });

    expect(response.status).toBe(422);
    const { error } = (await response.json()) as {
      error: { code: string; message: string; checks: { level: string }[] };
    };
    expect(error.code).toBe("liquid_syntax");
    const problems = error.checks.filter((check) => check.level === "error");
    expect(problems.length).toBeGreaterThan(0);
    expect(error.message).toBe(
      `This email has ${String(problems.length)} problems to fix before a test can be sent.`,
    );
    expect(api.testSends.some((mail) => mail.to === email)).toBe(false);
  });

  describe("a draft with something that could harm whoever opens it is never sent, nor previewed", () => {
    test.each(hostile)("%s", async (_, { elements, slots }) => {
      const workspace = await workspaceWithTemplate(api);
      const email = testEmail("inbox");
      await addVerifiedAddress(api, workspace, email);
      const base = "/v1/templates/booking.confirmed";
      const designed = await workspace.put(`${base}/body-design`, {
        design: { version: 1, elements },
      });
      expect(designed.status).toBe(200);
      for (const [slot, value] of Object.entries(slots)) {
        expect((await workspace.put(`${base}/slots/${slot}/en-US`, { value })).status).toBe(200);
      }

      const response = await workspace.post("/v1/test-sends", {
        template: "booking.confirmed",
        to: email,
      });

      expect(response.status).toBe(422);
      const { error } = (await response.json()) as {
        error: { code: string; message: string; checks: VersionCheckLike[] };
      };
      const problems = error.checks.filter((check) => check.level === "error");
      expect(problems).toContainEqual(expect.objectContaining({ check: "urls", unsafe: true }));
      expect(error.message).toMatch(
        /^This email has \d+ problems? to fix before a test can be sent\.$/,
      );
      expect(api.testSends.some((mail) => mail.to === email)).toBe(false);
      const preview = await workspace.post("/v1/preview", {
        template: "booking.confirmed",
        unfinished: true,
      });
      expect(preview.status).toBe(422);
    });

    test("an address that's only unfinished still goes out in a test: a link to http://", async () => {
      const workspace = await workspaceWithTemplate(api);
      const email = testEmail("inbox");
      await addVerifiedAddress(api, workspace, email);
      const base = "/v1/templates/booking.confirmed";
      expect(
        (
          await workspace.put(`${base}/body-design`, {
            design: {
              version: 1,
              elements: [{ id: "el_go", type: "button", url: "http://example.com/book" }],
            },
          })
        ).status,
      ).toBe(200);
      expect(
        (await workspace.put(`${base}/slots/el_go.label/en-US`, { value: "Book" })).status,
      ).toBe(200);

      const response = await workspace.post("/v1/test-sends", {
        template: "booking.confirmed",
        to: email,
      });

      expect(response.status).toBe(201);
      const sent = (await response.json()) as { checks: VersionCheckLike[] };
      expect(sent.checks.filter((check) => check.level === "error")).toEqual([
        expect.objectContaining({ check: "urls" }),
      ]);
      expect(sent.checks.some((check) => check.unsafe)).toBe(false);
    });
  });

  test("a sender name mail servers would refuse stops a test, in plain words", async () => {
    const workspace = await workspaceWithTemplate(api);
    const email = testEmail("inbox");
    await addVerifiedAddress(api, workspace, email);
    const named = await workspace.put("/v1/theme/senderAddress", { value: "not an address" });

    const response = await workspace.post("/v1/test-sends", {
      template: "booking.confirmed",
      to: email,
    });

    expect(named.status).toBe(200);
    expect(response.status).toBe(422);
    const { error } = (await response.json()) as {
      error: { message: string; checks: { check: string }[] };
    };
    expect(error.message).toBe("This email has 1 problem to fix before a test can be sent.");
    expect(error.checks).toContainEqual(expect.objectContaining({ check: "sender" }));
    expect(api.testSends.some((mail) => mail.to === email)).toBe(false);
  });

  test("a test send made with a member's CLI key is in the audit log with that key, without its payload", async () => {
    const workspace = await workspaceWithTemplate(api);
    const email = testEmail("inbox");
    await addVerifiedAddress(api, workspace, email);

    const sent = await workspace.post("/v1/test-sends", {
      template: "booking.confirmed",
      to: email,
      data: { firstName: "Grace Hopper", reference: "R-1" },
    });
    expect(sent.status).toBe(201);

    const audit = await workspace.owner.get("/v1/audit");
    const { events } = (await audit.json()) as {
      events: { method: string; path: string; keyId: string | null; body: unknown }[];
    };
    const recorded = events.find((event) => event.path === "/v1/test-sends");
    expect(recorded).toMatchObject({
      method: "POST",
      keyId: expect.any(String),
      body: { template: "booking.confirmed", to: email },
    });
    expect(JSON.stringify(recorded)).not.toContain("Grace Hopper");
  });
});

const sendTo = (as: Caller, to: string) =>
  as.post("/v1/test-sends", { template: "booking.confirmed", to });
const sendWelcome = (as: Caller, to: string) =>
  as.post("/v1/test-sends", { template: "welcome", to });

describe("test send rate limits", () => {
  const limits = {
    sendsPerMemberPerHour: 3,
    sendsPerWorkspacePerHour: 5,
    confirmationsPerMemberPerHour: 2,
    confirmationsPerWorkspacePerHour: 3,
    addressesPerMember: 3,
  };
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi({ testSendLimits: limits });
  });
  afterAll(() => api.close());
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-05T10:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("a member gets a set number of test sends an hour, then 429 with when to retry, then more as the hour rolls on", async () => {
    const workspace = await workspaceWithTemplate(api);
    const email = testEmail("inbox");
    await addVerifiedAddress(api, workspace, email);

    for (const minute of ["00", "10", "20"]) {
      vi.setSystemTime(new Date(`2026-11-05T10:${minute}:00Z`));
      expect((await sendTo(workspace, email)).status).toBe(201);
    }
    vi.setSystemTime(new Date("2026-11-05T10:30:00Z"));
    const refused = await sendTo(workspace, email);

    expect(refused.status).toBe(429);
    // The 10:00 send leaves the window at 11:00, 30 minutes from now.
    expect(refused.headers.get("retry-after")).toBe("1800");
    expect(await refused.json()).toMatchObject({
      error: { code: "rate_limited", retryAfter: 1800 },
    });
    expect(api.testSends.filter((mail) => mail.to === email)).toHaveLength(3);

    vi.setSystemTime(new Date("2026-11-05T11:00:01Z"));
    expect((await sendTo(workspace, email)).status).toBe(201);
    expect((await sendTo(workspace, email)).status).toBe(429);
  });

  test("sends to the sign-in email draw on the same limit as sends to test addresses", async () => {
    const workspace = await workspaceWithTemplate(api);
    const email = testEmail("inbox");
    await addVerifiedAddress(api, workspace, email);
    const { owner } = workspace;

    expect((await sendTo(owner, owner.email)).status).toBe(201);
    expect((await sendTo(owner, email)).status).toBe(201);
    expect((await sendTo(owner, owner.email)).status).toBe(201);

    expect((await sendTo(owner, owner.email)).status).toBe(429);
    expect((await sendTo(owner, email)).status).toBe(429);
  });

  test("the Workspace's limit counts every member's test sends, while each member's own limit is separate", async () => {
    const workspace = await workspaceWithTemplate(api);
    const ownerInbox = testEmail("owner-inbox");
    await addVerifiedAddress(api, workspace, ownerInbox);
    const editor = await workspace.addMember("editor");
    const editorInbox = testEmail("editor-inbox");
    await addVerifiedAddress(api, editor, editorInbox);
    const manager = await workspace.addMember("manager");
    const adminInbox = testEmail("admin-inbox");
    await addVerifiedAddress(api, manager, adminInbox);

    for (let i = 0; i < 3; i++) expect((await sendTo(workspace, ownerInbox)).status).toBe(201);
    expect((await sendTo(workspace, ownerInbox)).status).toBe(429);
    for (let i = 0; i < 2; i++) expect((await sendTo(editor, editorInbox)).status).toBe(201);

    const refused = await sendTo(manager, adminInbox);

    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({
      error: { code: "rate_limited", message: expect.stringContaining("this Workspace") },
    });
  });

  test("a CLI key draws on its member's limit, so an agent gets no more sends than its human", async () => {
    const workspace = await workspaceWithTemplate(api);
    const email = testEmail("inbox");
    await addVerifiedAddress(api, workspace, email);

    for (let i = 0; i < 2; i++) expect((await sendTo(workspace.owner, email)).status).toBe(201);
    expect((await sendTo(workspace, email)).status).toBe(201);
    expect((await sendTo(workspace, email)).status).toBe(429);
    expect((await sendTo(workspace.owner, email)).status).toBe(429);
  });

  test("a send that fails before going out doesn't use up the limit", async () => {
    const workspace = await workspaceWithTemplate(api);
    const email = testEmail("inbox");
    await addVerifiedAddress(api, workspace, email);

    for (let i = 0; i < 5; i++) {
      const response = await workspace.post("/v1/test-sends", {
        template: "no.such.template",
        to: email,
      });
      expect(response.status).toBe(404);
    }

    expect((await sendTo(workspace, email)).status).toBe(201);
  });

  test("confirmation emails are limited too, so adding addresses can't be used to mail strangers", async () => {
    const workspace = await api.createWorkspace("Acme");
    const first = testEmail("a");

    expect((await workspace.post("/v1/test-addresses", { email: first })).status).toBe(201);
    // Asking again re-sends the link, and counts.
    expect((await workspace.post("/v1/test-addresses", { email: first })).status).toBe(201);
    const refused = await workspace.post("/v1/test-addresses", { email: testEmail("b") });

    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ error: { code: "rate_limited" } });
    expect(api.outbox.filter((mail) => mail.to === first)).toHaveLength(2);
    expect(await listAddresses(workspace)).toHaveLength(1);
  });

  test("a member can hold only so many test addresses", async () => {
    const workspace = await api.createWorkspace("Acme");
    for (const hour of ["10", "11", "12"]) {
      vi.setSystemTime(new Date(`2026-11-05T${hour}:00:00Z`));
      await addAddress(workspace, testEmail(`inbox${hour}`));
    }

    vi.setSystemTime(new Date("2026-11-05T14:00:00Z"));
    const refused = await workspace.post("/v1/test-addresses", { email: testEmail("one-more") });

    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ error: { code: "too_many_addresses" } });
  });

  test("a confirmation link stops working after 24 hours", async () => {
    const workspace = await api.createWorkspace("Acme");
    const email = testEmail("inbox");
    await addAddress(workspace, email);
    const link = confirmationLink(api, email);

    vi.setSystemTime(new Date("2026-11-06T10:00:01Z"));

    expect((await api.fetch(link, { method: "POST" })).status).toBe(400);
    expect(await listAddresses(workspace)).toMatchObject([{ email, verified: false }]);
  });
});

describe("when the sender refuses", () => {
  let api: TestApi;
  let sesUp = false;
  beforeAll(async () => {
    const working = createMemoryOutbox();
    api = await createTestApi({
      testSendLimits: { sendsPerMemberPerHour: 1 },
      testSender: {
        async send(mail) {
          if (!sesUp) throw new MailError("SendingPausedException", "Sending is paused");
          return working.send(mail);
        },
      },
    });
  });
  afterAll(() => api.close());

  test("the test send fails with 502 send_failed and doesn't use up the limit", async () => {
    const workspace = await workspaceWithTemplate(api);
    const email = testEmail("inbox");
    await addVerifiedAddress(api, workspace, email);
    const send = () =>
      workspace.post("/v1/test-sends", { template: "booking.confirmed", to: email });

    const failed = await send();

    expect(failed.status).toBe(502);
    expect(await failed.json()).toMatchObject({ error: { code: "send_failed" } });
    sesUp = true;
    expect((await send()).status).toBe(201);
  });
});
