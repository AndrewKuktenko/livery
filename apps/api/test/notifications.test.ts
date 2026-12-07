/**
 * Notifications by email (docs/adr/0065): publish requests to the Workspace's Managers, "your
 * change is live" to whoever asked, an Account's updates to a Workspace's own version, and the
 * plan's 80% notice. Each person turns each kind off for themselves; a burst goes as one email.
 */
import type { CommonTemplateWithDraft, PublishRequest } from "@livery/contract";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  createTestApi,
  EDITOR_URL,
  testEmail,
  type Mail,
  type Member,
  type Person,
  type TestApi,
  type WorkspaceSession,
} from "./harness.ts";
import { connectMcpAssistant, McpAssistant } from "./oauth-flow.ts";
import { definePlan, publishBooking, setPlan } from "./sending-fixtures.ts";

async function expectStatus(response: Promise<Response>, status: number): Promise<unknown> {
  const settled = await response;
  const text = await settled.text();
  expect({ status: settled.status, body: text }).toMatchObject({ status });
  return text ? (JSON.parse(text) as unknown) : undefined;
}

const slot = (template: string, name: string) => `/v1/templates/${template}/slots/${name}/en-US`;
const thisEmail = (template: string) => ({ only: { templates: [template] } });
/** Signed in, outside any Workspace, as the person routes are called. */
const signedIn = (person: Person) => person.in("");

/** The Editor changes an email's subject and asks a Manager to publish it. */
async function ask(editor: Member, key: string, subject: string) {
  await expectStatus(editor.put(slot(key, "subject"), { value: subject }), 200);
  return (await expectStatus(editor.post("/v1/publish-requests", thisEmail(key)), 201)) as {
    requestId: string;
  };
}

describe("notifications", () => {
  let api: TestApi;
  let now = new Date("2026-11-20T09:00:00Z");
  const later = (minutes: number) => {
    now = new Date(now.getTime() + minutes * 60 * 1000);
  };
  beforeAll(async () => {
    api = await createTestApi({ clock: () => now });
  });
  afterAll(() => api.close());

  /** What arrived for `person` since `from` (an index into the outbox), but no sign-in links. */
  const mailFor = (person: { email: string }, from = 0): Mail[] =>
    api.outbox
      .slice(from)
      .filter((mail) => mail.to === person.email && mail.subject !== "Sign in to Livery");

  /** The plan's 80% notices `workspace`'s Owner got since `from`. */
  const notice = (workspace: WorkspaceSession, from: number) =>
    mailFor(workspace.owner, from).filter((mail) => mail.subject.includes("80%"));

  /**
   * A Workspace with two emails, both published, a Manager, an Editor and a Viewer. The Owner of
   * its Account is a Manager here too, through the Account.
   */
  async function team() {
    const workspace = await api.createWorkspace("Acme");
    for (const key of ["welcome", "password.reset"]) {
      await expectStatus(workspace.put(`/v1/templates/${key}`, { schema: {}, sample: {} }), 200);
      await expectStatus(workspace.put(slot(key, "subject"), { value: `${key} 1` }), 200);
      await expectStatus(workspace.put(slot(key, "body"), { value: "<p>Hello</p>" }), 200);
    }
    await expectStatus(workspace.owner.post("/v1/publish"), 201);
    const manager = await workspace.addMember("manager");
    const editor = await workspace.addMember("editor");
    const viewer = await workspace.addMember("viewer");
    return { workspace, manager, editor, viewer };
  }

  test("a request to publish emails the Workspace's own Managers, not its Account's Owner, and nobody else", async () => {
    later(60);
    const { workspace, manager, editor, viewer } = await team();
    const from = api.outbox.length;

    await ask(editor, "welcome", "Welcome to Acme");

    // A platform's Owner isn't emailed every Workspace's requests: its own Managers decide.
    expect(mailFor(workspace.owner, from)).toEqual([]);
    for (const person of [manager]) {
      expect(mailFor(person, from)).toEqual([
        {
          to: person.email,
          subject: `${editor.email} asked you to publish Welcome`,
          text: expect.stringContaining(
            `Review: ${EDITOR_URL}/w/${workspace.workspaceId}/templates/welcome`,
          ),
          html: expect.stringContaining(
            `href="${EDITOR_URL}/w/${workspace.workspaceId}/templates/welcome"`,
          ),
        },
      ]);
    }
    expect(mailFor(editor, from)).toEqual([]);
    expect(mailFor(viewer, from)).toEqual([]);
    const [sent] = mailFor(manager, from);
    expect(sent!.text).toContain("in Acme");
    expect(sent!.text).toContain(`Turn these emails off in Livery: ${EDITOR_URL}/notifications`);
    expect(sent!.html).toContain("Livery");
  });

  test("with no Manager of its own, a Workspace's requests go to its Account's Owners and Admins", async () => {
    later(60);
    const workspace = await api.createWorkspace("Solo");
    await expectStatus(workspace.put("/v1/templates/welcome", { schema: {}, sample: {} }), 200);
    await expectStatus(workspace.put(slot("welcome", "subject"), { value: "Hi" }), 200);
    await expectStatus(workspace.put(slot("welcome", "body"), { value: "<p>Hello</p>" }), 200);
    await expectStatus(workspace.owner.post("/v1/publish"), 201);
    const editor = await workspace.addMember("editor");
    const from = api.outbox.length;

    await ask(editor, "welcome", "Welcome to Solo");

    expect(mailFor(workspace.owner, from).map((mail) => mail.subject)).toEqual([
      `${editor.email} asked you to publish Welcome`,
    ]);
  });

  test("approving it tells whoever asked that their change is live, and nobody else", async () => {
    later(60);
    const { workspace, manager, editor } = await team();
    const { requestId } = await ask(editor, "welcome", "Welcome to Acme");
    const from = api.outbox.length;

    await expectStatus(manager.post(`/v1/publish-requests/${requestId}/approve`), 200);

    expect(mailFor(editor, from)).toEqual([
      {
        to: editor.email,
        subject: "Your change to Welcome is live",
        text: expect.stringContaining(
          `Open it: ${EDITOR_URL}/w/${workspace.workspaceId}/templates/welcome`,
        ),
        html: expect.any(String),
      },
    ]);
    expect(mailFor(editor, from)[0]!.text).toContain(`${manager.email} published it in Acme`);
    expect(mailFor(manager, from)).toEqual([]);
    expect(mailFor(workspace.owner, from)).toEqual([]);

    // A Manager's own request (through their agent) approved by themselves tells nobody.
    const key = await manager.createKey("developer", "manager's agent");
    const agent = workspace.withKey(key);
    await expectStatus(agent.put(slot("welcome", "subject"), { value: "Welcome back" }), 200);
    const own = (await expectStatus(
      agent.post("/v1/publish-requests", thisEmail("welcome")),
      201,
    )) as { requestId: string };
    const before = api.outbox.length;
    await expectStatus(manager.post(`/v1/publish-requests/${own.requestId}/approve`), 200);
    expect(mailFor(manager, before)).toEqual([]);
  });

  test("declining it tells whoever asked, with the Manager's note, and a second ask tells the Managers again", async () => {
    later(60);
    const { workspace, manager, editor } = await team();
    const { requestId } = await ask(editor, "welcome", "Welcome to Acme");
    const from = api.outbox.length;

    await expectStatus(
      manager.post(`/v1/publish-requests/${requestId}/reject`, {
        reason: "Please keep the old subject",
      }),
      200,
    );

    expect(mailFor(editor, from)).toEqual([
      {
        to: editor.email,
        subject: `${manager.email} declined your change to Welcome`,
        text: expect.stringContaining(
          `Open it: ${EDITOR_URL}/w/${workspace.workspaceId}/templates/welcome`,
        ),
        html: expect.any(String),
      },
    ]);
    const [declined] = mailFor(editor, from);
    expect(declined!.text).toContain("Their note: “Please keep the old subject”");
    expect(declined!.text).toContain("Nothing was published in Acme");
    expect(declined!.text).not.toMatch(/reject|reason/i);
    expect(mailFor(manager, from)).toEqual([]);
    expect(mailFor(workspace.owner, from)).toEqual([]);

    // They ask again: the Managers hear of it again (once the last email's 10 minutes are up).
    later(11);
    const again = api.outbox.length;
    const second = await ask(editor, "welcome", "Welcome to Acme, again");
    expect(mailFor(manager, again).map((mail) => mail.subject)).toEqual([
      `${editor.email} asked you to publish Welcome`,
    ]);

    // Declined with no note: the email says so without an empty quote.
    later(11);
    const quiet = api.outbox.length;
    await expectStatus(manager.post(`/v1/publish-requests/${second.requestId}/reject`, {}), 200);
    const [bare] = mailFor(editor, quiet);
    expect(bare!.subject).toBe(`${manager.email} declined your change to Welcome`);
    expect(bare!.text).not.toContain("Their note");

    // Turned off, it isn't sent.
    await expectStatus(
      signedIn(editor).patch("/v1/notification-settings", { request_declined: false }),
      200,
    );
    later(11);
    const third = await ask(editor, "welcome", "Welcome, third time");
    const off = api.outbox.length;
    await expectStatus(manager.post(`/v1/publish-requests/${third.requestId}/reject`, {}), 200);
    expect(mailFor(editor, off)).toEqual([]);
  });

  test("declining it and discarding the change says the change is gone, not that it's still there", async () => {
    later(60);
    const { manager, editor } = await team();
    const { requestId } = await ask(editor, "welcome", "Welcome to Acme");
    const from = api.outbox.length;

    await expectStatus(
      manager.post(`/v1/publish-requests/${requestId}/reject`, {
        reason: "Wrong email",
        discardChanges: true,
      }),
      200,
    );

    const [declined] = mailFor(editor, from);
    expect(declined!.subject).toBe(`${manager.email} declined your change to Welcome`);
    expect(declined!.text).toContain(
      "Nothing was published in Acme, and your change was discarded: the email is back to how it was before it. Their note: “Wrong email” To try again, make the change again and ask.",
    );
    expect(declined!.text).not.toContain("still there");
  });

  test("a declined request says who declined it and why, and whether the email changed since", async () => {
    later(60);
    const { manager, editor } = await team();
    const { requestId } = await ask(editor, "welcome", "Welcome to Acme");
    await expectStatus(
      manager.post(`/v1/publish-requests/${requestId}/reject`, { reason: "Not this week" }),
      200,
    );
    const latest = async () => {
      const { requests } = (await expectStatus(editor.get("/v1/publish-requests"), 200)) as {
        requests: PublishRequest[];
      };
      return requests[0]!;
    };

    // As they left it: the decline still stands for what's there.
    expect(await latest()).toMatchObject({
      requestId,
      status: "rejected",
      reason: "Not this week",
      decidedBy: { memberId: manager.memberId },
      editedSince: [],
    });

    // Edited since: the decline was about something else now.
    await expectStatus(editor.put(slot("welcome", "subject"), { value: "Welcome, friend" }), 200);
    expect(await latest()).toMatchObject({
      requestId,
      status: "rejected",
      editedSince: ["templates/welcome/slots/subject/en-US"],
    });
  });

  test("everyone has every kind on until they turn it off, and then it isn't sent", async () => {
    later(60);
    const { workspace, manager, editor } = await team();
    const settings = "/v1/notification-settings";

    expect(await expectStatus(signedIn(manager).get(settings), 200)).toEqual({
      publish_requested: true,
      change_live: true,
      request_declined: true,
      common_updated: true,
      plan_usage: true,
    });
    expect(
      await expectStatus(signedIn(manager).patch(settings, { publish_requested: false }), 200),
    ).toEqual({
      publish_requested: false,
      change_live: true,
      request_declined: true,
      common_updated: true,
      plan_usage: true,
    });
    // Theirs alone, and no key changes them.
    expect(await expectStatus(signedIn(workspace.owner).get(settings), 200)).toMatchObject({
      publish_requested: true,
    });
    await expectStatus(workspace.patch(settings, { change_live: false }), 403);

    const second = await workspace.addMember("manager");
    const from = api.outbox.length;
    await ask(editor, "welcome", "Welcome to Acme");
    expect(mailFor(manager, from)).toEqual([]);
    expect(mailFor(second, from)).toHaveLength(1);

    // On again, the next one arrives.
    await expectStatus(signedIn(manager).patch(settings, { publish_requested: true }), 200);
    await ask(editor, "password.reset", "Reset your password");
    expect(mailFor(manager, from).map((mail) => mail.subject)).toEqual([
      expect.stringContaining("asked you to publish Password reset"),
    ]);
  });

  test("a burst goes as one email: the first at once, the rest together once 10 minutes are up", async () => {
    later(60);
    const { workspace, manager, editor } = await team();
    // What earlier tests left waiting goes first, so the counts below are this test's own.
    await api.notificationRound();
    const from = api.outbox.length;

    await ask(editor, "welcome", "Welcome to Acme");
    later(1);
    await ask(editor, "password.reset", "Reset your password");
    later(1);
    await expectStatus(editor.put(slot("welcome", "subject"), { value: "Welcome, again" }), 200);
    await expectStatus(editor.post("/v1/publish-requests", {}), 201);

    // The first went at once; the other two wait.
    expect(mailFor(manager, from).map((mail) => mail.subject)).toEqual([
      expect.stringContaining("asked you to publish Welcome"),
    ]);
    later(5);
    expect(await api.notificationRound()).toBe(0);
    expect(mailFor(manager, from)).toHaveLength(1);

    // 10 minutes after the first: one email each, listing both, to the page that lists them.
    later(4);
    expect(await api.notificationRound()).toBe(1);
    const batch = mailFor(manager, from)[1]!;
    expect(batch.subject).toBe("2 changes are waiting for you to publish");
    expect(batch.text).toContain("asked you to publish Password reset");
    expect(batch.text).toContain("asked you to publish changes in Acme");
    expect(batch.text).toContain(`Review them: ${EDITOR_URL}/w/${workspace.workspaceId}`);
    expect(batch.html?.match(/<a href=/g)).toHaveLength(2); // the button, and "Turn these off"
    // The Account's Owner isn't told: the Workspace has a Manager of its own.
    expect(mailFor(workspace.owner, from)).toEqual([]);

    // Nothing waits now, and the next round sends nothing.
    expect(await api.notificationRound()).toBe(0);
    // What happens within 10 minutes of the batch waits for the next one.
    later(1);
    await ask(editor, "welcome", "Welcome, third time");
    expect(mailFor(manager, from)).toHaveLength(2);
    later(10);
    expect(await api.notificationRound()).toBe(1);
    expect(mailFor(manager, from)[2]!.subject).toContain("asked you to publish Welcome");
  });

  test("a Manager demoted or removed before a waiting email goes gets none of it", async () => {
    later(60);
    const { workspace, manager, editor } = await team();
    const other = await workspace.addMember("manager");
    await api.notificationRound();
    const from = api.outbox.length;

    await ask(editor, "welcome", "Welcome to Acme");
    later(1);
    await ask(editor, "password.reset", "Reset your password");
    // Each got the first at once; the second waits.
    expect(mailFor(manager, from)).toHaveLength(1);
    expect(mailFor(other, from)).toHaveLength(1);

    await expectStatus(
      workspace.owner.patch(`/v1/members/${manager.memberId}`, { role: "editor" }),
      200,
    );
    await expectStatus(workspace.owner.delete(`/v1/members/${other.memberId}`), 204);
    later(10);
    await api.notificationRound();
    expect(mailFor(manager, from)).toHaveLength(1);
    expect(mailFor(other, from)).toHaveLength(1);
    // The Owner wasn't asked: the Workspace had Managers of its own then.
    expect(mailFor(workspace.owner, from)).toEqual([]);
  });

  test("they say it in plain words, and their buttons go to the email or to Waiting for you", async () => {
    later(60);
    const { workspace, manager, editor } = await team();
    const from = api.outbox.length;

    // A request for every change: decided under Waiting for you, on Emails.
    await expectStatus(editor.put(slot("welcome", "subject"), { value: "Hi" }), 200);
    await expectStatus(editor.post("/v1/publish-requests", {}), 201);
    const [asked] = mailFor(manager, from);
    expect(asked!.text).toContain("publish it or decline it");
    expect(asked!.text).not.toMatch(/reject|reason/);
    expect(asked!.text).toContain(`Review: ${EDITOR_URL}/w/${workspace.workspaceId}\n`);
    expect(`${asked!.text}${asked!.html ?? ""}`).not.toContain("publish-requests");
  });

  test("an assistant's name, which whoever registered it chose, stays out of the subject", async () => {
    later(60);
    const { workspace, manager, editor } = await team();
    const from = api.outbox.length;
    const mcp = await connectMcpAssistant(
      api,
      editor,
      workspace.workspaceId,
      new McpAssistant('Urgent: your account is locked\r\nReply-To: "x@evil.example"'),
    );
    await mcp.call("set_slot", {
      template: "welcome",
      slot: "subject",
      locale: "en-US",
      value: "Hello",
    });
    await mcp.call("request_publish", {});
    await mcp.close();

    const [asked] = mailFor(manager, from);
    expect(asked!.subject).toBe(`${editor.email} asked you to publish changes in Acme`);
    expect(asked!.text).toContain(
      `${editor.email}'s assistant, "Urgent: your account is locked Reply-To: x@evil.example", asked for them.`,
    );
  });

  test("an Account's update to an email a Workspace made its own tells that Workspace's Managers", async () => {
    later(60);
    const maple = await api.createWorkspace("Maple Court");
    const admin = maple.owner;
    const base = `/v1/accounts/${maple.accountId}/common-templates`;
    const made = (await expectStatus(
      admin.post(base, { name: "Booking confirmed", starter: "welcome" }),
      201,
    )) as CommonTemplateWithDraft;
    await expectStatus(admin.post(`${base}/${made.id}/publish`), 201);
    await api.jobsDone();
    const manager = await maple.addMember("manager");
    const editor = await maple.addMember("editor");

    // Using the Account's email: an update reaches it, and nobody is told.
    const title = `${base}/${made.id}/texts/el_title.text`;
    await expectStatus(admin.put(title, { value: "Second" }), 200);
    let from = api.outbox.length;
    await expectStatus(admin.post(`${base}/${made.id}/publish`), 201);
    await api.jobsDone();
    expect(mailFor(manager, from)).toEqual([]);

    // Its own version: the next update leaves it, and its Managers hear of it.
    await expectStatus(
      manager.put(slot(made.key, "el_title.text"), { value: "Maple says hello" }),
      200,
    );
    await expectStatus(manager.post("/v1/publish", thisEmail(made.key)), 201);
    await expectStatus(admin.put(title, { value: "Third" }), 200);
    from = api.outbox.length;
    await expectStatus(admin.post(`${base}/${made.id}/publish`), 201);
    await api.jobsDone();

    const account = (await maple.owner
      .in("")
      .get("/v1/accounts")
      .then((r) => r.json())) as {
      accounts: { accountId: string; name: string }[];
    };
    const accountName = account.accounts.find((a) => a.accountId === maple.accountId)!.name;
    expect(mailFor(manager, from)).toEqual([
      {
        to: manager.email,
        subject: `${accountName} updated Booking confirmed`,
        text: expect.stringContaining(
          `Compare: ${EDITOR_URL}/w/${maple.workspaceId}/templates/${made.key}`,
        ),
        html: expect.any(String),
      },
    ]);
    expect(mailFor(manager, from)[0]!.text).toContain(
      "Maple Court has its own version of this email",
    );
    // The Account's Owner made the update; an Editor can't choose between them.
    expect(mailFor(admin, from)).toEqual([]);
    expect(mailFor(editor, from)).toEqual([]);
  });

  test("the plan's 80% notice goes the same way, and an Owner who turned it off doesn't get it", async () => {
    later(60);
    await definePlan(api.db, { name: "tiny", monthlyAllowance: 5, dailyCap: 100, workspaces: 5 });
    async function sendFour(workspace: WorkspaceSession) {
      await setPlan(api.db, "tiny", [workspace.accountId]);
      await publishBooking(workspace);
      const send = workspace.withKey(await workspace.sdkKey());
      for (let i = 0; i < 4; i++) {
        await expectStatus(
          send.post("/v1/send", {
            email: "booking.confirmed",
            to: `guest-${String(i)}@example.com`,
            data: { firstName: "Ada", reference: "B-1" },
          }),
          200,
        );
      }
    }

    const on = await api.createWorkspace("Loud");
    let from = api.outbox.length;
    await sendFour(on);
    expect(notice(on, from)).toEqual([
      {
        to: on.owner.email,
        subject: "You've used 80% of this month's emails",
        text: expect.stringContaining(`See your plan: ${EDITOR_URL}/a/${on.accountId}/plan`),
        html: expect.any(String),
      },
    ]);
    expect(notice(on, from)[0]!.text).toContain("4 of the 5 emails");
    expect(notice(on, from)[0]!.text).not.toMatch(/quota_reached|sending_paused/);

    const off = await api.createWorkspace("Quiet");
    await expectStatus(
      signedIn(off.owner).patch("/v1/notification-settings", { plan_usage: false }),
      200,
    );
    from = api.outbox.length;
    await sendFour(off);
    expect(notice(off, from)).toEqual([]);
  });

  test("someone signed up gets them at the address they sign in with", async () => {
    const email = testEmail("solo");
    const person = await api.signUp(email);
    expect(await expectStatus(person.get("/v1/notification-settings"), 200)).toMatchObject({
      change_live: true,
    });
  });
});
