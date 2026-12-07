import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { BASE_URL, createTestApi, EDITOR_URL, testEmail, type TestApi } from "./harness.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));
const quiet = { write: () => true };
const sample = { firstName: "Ada", reference: "B-1042", date: "12 May" };

/** A response's status and error code. */
async function statusOf(response: Promise<Response>) {
  const settled = await response;
  return {
    status: settled.status,
    code: ((await settled.json()) as { error?: { code: string } }).error?.code,
  };
}

describe("signing in and Workspaces", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("a person signs up, creates a Workspace in their Account, and makes a CLI key that can push", async () => {
    const ada = await api.signUp("ada@example.com");

    const created = await ada.post("/v1/workspaces", { name: "Acme" });
    expect(created.status).toBe(201);
    const { workspaceId, name } = (await created.json()) as { workspaceId: string; name: string };
    expect(name).toBe("Acme");

    const acme = ada.in(workspaceId);
    expect(await (await acme.get("/v1/members")).json()).toEqual({
      // The Account's Owner manages it with no membership of their own.
      members: [
        {
          memberId: expect.any(String),
          email: "ada@example.com",
          role: "manager",
          accountRole: "owner",
        },
      ],
    });

    const created2 = await acme.post("/v1/keys", { kind: "developer", name: "laptop" });
    expect(created2.status).toBe(201);
    const { key } = (await created2.json()) as { key: string };

    const exitCode = await runCli(["push", "--file", templatesFile], {
      env: { LIVERY_API_KEY: key, LIVERY_API_URL: BASE_URL },
      fetch: api.fetch,
      stdout: quiet,
      stderr: quiet,
    });
    expect(exitCode).toBe(0);
    expect((await acme.get("/v1/templates/booking.confirmed")).status).toBe(200);
  });

  test("a person signs in with a magic link sent to their email", async () => {
    const email = testEmail();
    const grace = await api.signInWithMagicLink(email);

    expect(api.outbox.at(-1)).toMatchObject({ to: email, subject: "Sign in to Livery" });
    const session = (await (await grace.get("/v1/auth/get-session")).json()) as {
      user: { email: string; emailVerified: boolean };
    };
    expect(session.user).toMatchObject({ email, emailVerified: true });
    expect((await grace.post("/v1/workspaces", { name: "Grace's" })).status).toBe(201);
  });

  test("an emailed sign-in link proves a signed-up person's address, and ends their password session", async () => {
    // Confirming an email has its own link, which keeps the password (docs/adr/0086). The
    // ordinary sign-in link still proves the address for whoever holds the mailbox (ADR 0024).
    const email = testEmail();
    const signedUp = await api.signUp(email);
    const ask = (to: string) =>
      api.fetch(new URL("/v1/auth/sign-in/magic-link", BASE_URL), {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE_URL },
        body: JSON.stringify({ email: to, callbackURL: "/" }),
      });

    expect((await ask(email)).status).toBe(200);

    const mail = api.outbox.at(-1)!;
    expect(mail).toMatchObject({ to: email, subject: "Sign in to Livery" });
    const link = /https?:\/\/\S+/.exec(mail.text)![0];
    const opened = await api.fetch(link, { redirect: "manual" });
    expect(opened.status).toBe(302);
    const session = (await (await signedUp.get("/v1/auth/get-session")).json()) as {
      user: { emailVerified: boolean };
    } | null;
    // Better Auth ended the password session when the link proved the address (ADR 0024).
    expect(session).toBeNull();
    const proven = (await (
      await api.fetch(new URL("/v1/auth/get-session", BASE_URL), {
        headers: {
          cookie: opened.headers
            .getSetCookie()
            .map((c) => c.split(";")[0])
            .join("; "),
        },
      })
    ).json()) as { user: { email: string; emailVerified: boolean } };
    expect(proven.user).toMatchObject({ email, emailVerified: true });
  });

  test("a password sign-in for a person with no password says the address signs in with emailed links", async () => {
    const email = testEmail();
    await api.signInWithMagicLink(email);
    const signIn = (who: string) =>
      api.fetch(new URL("/v1/auth/sign-in/email", BASE_URL), {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE_URL },
        body: JSON.stringify({ email: who, password: "correct horse battery staple" }),
      });

    const withPassword = await api.signUp(testEmail("pat"), "another long password");

    const linkOnly = await signIn(email);
    const unknown = await signIn(testEmail("nobody"));
    const wrong = await signIn(withPassword.email);

    expect(linkOnly.status).toBe(401);
    expect(await linkOnly.json()).toMatchObject({
      code: "SIGNS_IN_WITH_LINKS",
      message: expect.stringContaining("This email address signs in with emailed links"),
    });
    for (const refused of [unknown, wrong]) {
      expect(refused.status).toBe(401);
      expect(await refused.json()).toMatchObject({ code: "INVALID_EMAIL_OR_PASSWORD" });
    }
  });

  test("a Manager renames their Workspace, signed in; Editors, Viewers and keys can't", async () => {
    const acme = await api.createWorkspace("Acme Property Managment");
    const manager = await acme.addMember("manager");
    const editor = await acme.addMember("editor");
    const viewer = await acme.addMember("viewer");
    const rename = { name: "Acme Property Management" };

    expect(await statusOf(editor.patch("/v1/workspace", rename))).toEqual({
      status: 403,
      code: "forbidden",
    });
    expect((await viewer.patch("/v1/workspace", rename)).status).toBe(403);
    expect((await acme.patch("/v1/workspace", rename)).status).toBe(403);
    expect((await acme.owner.patch("/v1/workspace", { name: "" })).status).toBe(400);
    const renamed = await manager.patch("/v1/workspace", rename);

    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toEqual({
      workspaceId: acme.workspaceId,
      ...rename,
      // The slug stays as it was: renaming never breaks an app that names it by its slug.
      slug: "acme-property-managment",
    });
    const { workspaces } = (await (await manager.get("/v1/workspaces")).json()) as {
      workspaces: { name: string }[];
    };
    expect(workspaces.map((w) => w.name)).toEqual([rename.name]);
    const { events } = (await (await acme.owner.get("/v1/audit")).json()) as {
      events: { method: string; path: string; body: unknown }[];
    };
    expect(events[0]).toMatchObject({ method: "PATCH", path: "/v1/workspace", body: rename });
  });

  test("signing out ends the session", async () => {
    const ada = await api.signUp(testEmail());
    await ada.signOut();
    expect((await ada.post("/v1/workspaces", { name: "Too late" })).status).toBe(401);
  });

  test("a signed-in person lists the Workspaces they work in, with their Role in each", async () => {
    const adaEmail = testEmail("ada");
    const ada = await api.signInWithMagicLink(adaEmail);
    const [first] = (
      (await (await ada.get("/v1/workspaces")).json()) as {
        workspaces: { workspaceId: string; accountId: string }[];
      }
    ).workspaces;
    const created = await ada.post("/v1/workspaces", { name: "Acme" });
    const { workspaceId: acmeId } = (await created.json()) as { workspaceId: string };
    const globex = await api.createWorkspace("Globex");
    const invited = await globex.owner.post("/v1/invitations", {
      email: ada.email,
      role: "editor",
    });
    const { invitationId } = (await invited.json()) as { invitationId: string };
    expect((await ada.post(`/v1/invitations/${invitationId}/accept`)).status).toBe(200);
    await api.createWorkspace("Not Ada's");

    const listed = await ada.get("/v1/workspaces");

    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({
      workspaces: [
        {
          workspaceId: acmeId,
          name: "Acme",
          role: "manager",
          accountId: first!.accountId,
          accountRole: "owner",
        },
        // The one signing up made, named after them.
        {
          workspaceId: first!.workspaceId,
          name: adaEmail.split("@")[0],
          role: "manager",
          accountId: first!.accountId,
          accountRole: "owner",
        },
        {
          workspaceId: globex.workspaceId,
          name: "Globex",
          role: "editor",
          accountId: globex.accountId,
          accountRole: null,
        },
      ],
    });
  });

  test("API keys can't list Workspaces", async () => {
    const acme = await api.createWorkspace("Acme");
    expect((await acme.get("/v1/workspaces")).status).toBe(403);
  });

  test("a request with no session and no key is refused", async () => {
    const response = await api.fetch(new URL("/v1/members", BASE_URL));
    expect(response.status).toBe(401);
  });

  test("a signed-in person can't act in a Workspace they don't belong to", async () => {
    const acme = await api.createWorkspace("Acme");
    const stranger = await api.signUp(testEmail());
    const response = await stranger.in(acme.workspaceId).get("/v1/members");
    expect(response.status).toBe(403);
  });
});

describe("roles", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("Editors write drafts but can't publish; Managers and the Account's Owner publish", async () => {
    const acme = await api.createWorkspace("Acme");
    const editor = await acme.addMember("editor");
    const manager = await acme.addMember("manager");

    expect((await editor.put("/v1/theme/primaryColor", { value: "#0a7d5c" })).status).toBe(200);
    const refused = await editor.post("/v1/publish");
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({
      error: { code: "forbidden", message: "Your role can't publish" },
    });

    expect((await manager.post("/v1/publish")).status).toBe(201);
    expect((await acme.put("/v1/theme/primaryColor", { value: "#123456" })).status).toBe(200);
    expect((await acme.owner.post("/v1/publish")).status).toBe(201);
  });

  test("Editors can't roll back; Managers can, and the Version names them as its author", async () => {
    const acme = await api.createWorkspace("Acme");
    const editor = await acme.addMember("editor");
    const manager = await acme.addMember("manager");
    await acme.put("/v1/theme/footer", { value: "Acme" });
    await acme.owner.post("/v1/publish");
    await acme.put("/v1/theme/primaryColor", { value: "#0a7d5c" });
    await acme.owner.post("/v1/publish");

    expect((await editor.post("/v1/versions/1/rollback")).status).toBe(403);
    const rolledBack = await manager.post("/v1/versions/1/rollback");
    expect(rolledBack.status).toBe(201);
    expect(await rolledBack.json()).toMatchObject({
      number: 3,
      author: { type: "member", id: manager.memberId, keyId: null },
      rollbackTo: 1,
    });
  });
});

describe("inviting members", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("the Account's Owner invites someone by email with a role, and they join with it", async () => {
    const acme = await api.createWorkspace("Acme");
    const email = testEmail("lin");

    const invited = await acme.owner.post("/v1/invitations", { email, role: "manager" });
    expect(invited.status).toBe(201);
    const { invitationId } = (await invited.json()) as { invitationId: string };
    const mail = api.outbox.findLast((m) => m.to === email);
    expect(mail?.subject).toBe("Join Acme on Livery");
    // The link opens the editor's page for accepting it.
    expect(mail?.text).toContain(`${EDITOR_URL}/invitations/${invitationId}`);

    const lin = await api.signInWithMagicLink(email);
    const accepted = await lin.post(`/v1/invitations/${invitationId}/accept`);
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({
      workspaceId: acme.workspaceId,
      email,
      role: "manager",
    });
    const { members } = (await (await acme.owner.get("/v1/members")).json()) as {
      members: { email: string; role: string }[];
    };
    expect(members.map(({ email: e, role }) => ({ email: e, role }))).toContainEqual({
      email,
      role: "manager",
    });
  });

  test("the invitee, signed in and not yet a member, reads which Workspace the invitation is for", async () => {
    const acme = await api.createWorkspace("Acme Travel");
    const email = testEmail("lin");
    const invited = await acme.owner.post("/v1/invitations", { email, role: "manager" });
    const { invitationId, expiresAt } = (await invited.json()) as {
      invitationId: string;
      expiresAt: string;
    };

    const lin = await api.signInWithMagicLink(email);
    const response = await lin.get(`/v1/invitations/${invitationId}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      workspaceName: "Acme Travel",
      role: "manager",
      email,
      expiresAt,
    });
  });

  test("an invitation reads like it accepts: only its invitee, signed in with a proven email, and only while pending", async () => {
    const acme = await api.createWorkspace("Acme");
    const email = testEmail("kim");
    const invite = async (to: string) => {
      const invited = await acme.owner.post("/v1/invitations", { email: to, role: "editor" });
      return ((await invited.json()) as { invitationId: string }).invitationId;
    };
    const invitationId = await invite(email);
    const path = `/v1/invitations/${invitationId}`;

    expect(await statusOf(api.fetch(new URL(path, BASE_URL)))).toEqual({
      status: 401,
      code: "unauthorized",
    });
    // A password sign-up hasn't proven the address (and proving it later ends that session).
    const unproven = await api.signUp(email);
    expect(await statusOf(unproven.get(path))).toEqual({ status: 403, code: "forbidden" });
    const someoneElse = await api.signInWithMagicLink(testEmail("other"));
    expect(await statusOf(someoneElse.get(path))).toEqual({ status: 403, code: "forbidden" });
    const kim = await api.signInWithMagicLink(email);
    expect(await statusOf(acme.get(path))).toEqual({ status: 403, code: "forbidden" });
    expect(await statusOf(kim.get("/v1/invitations/not-an-id"))).toEqual({
      status: 404,
      code: "not_found",
    });
    expect(await statusOf(kim.get(`/v1/invitations/${crypto.randomUUID()}`))).toEqual({
      status: 404,
      code: "not_found",
    });

    expect((await kim.post(`${path}/accept`)).status).toBe(200);
    expect(await statusOf(kim.get(path))).toEqual({ status: 404, code: "not_found" });

    const goneEmail = testEmail("gone");
    const cancelled = await invite(goneEmail);
    expect((await acme.owner.delete(`/v1/invitations/${cancelled}`)).status).toBe(204);
    const gone = await api.signInWithMagicLink(goneEmail);
    expect(await statusOf(gone.get(`/v1/invitations/${cancelled}`))).toEqual({
      status: 404,
      code: "not_found",
    });
  });

  test("an expired invitation can't be read", async () => {
    const acme = await api.createWorkspace("Acme");
    const email = testEmail("late");
    const invited = await acme.owner.post("/v1/invitations", { email, role: "editor" });
    const { invitationId, expiresAt } = (await invited.json()) as {
      invitationId: string;
      expiresAt: string;
    };
    const late = await api.signInWithMagicLink(email);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.parse(expiresAt) + 60_000));
    try {
      expect((await late.get(`/v1/invitations/${invitationId}`)).status).toBe(404);
    } finally {
      vi.useRealTimers();
    }
  });

  test("inviting someone who is already a Member, or already invited, says so in Livery's words", async () => {
    const acme = await api.createWorkspace("Acme");
    const editor = await acme.addMember("editor");
    const email = testEmail("invitee");
    await acme.owner.post("/v1/invitations", { email, role: "editor" });

    const member = await acme.owner.post("/v1/invitations", {
      email: editor.email,
      role: "manager",
    });
    const invited = await acme.owner.post("/v1/invitations", { email, role: "editor" });

    expect(member.status).toBe(400);
    expect(await member.json()).toMatchObject({
      error: { message: `${editor.email} is already in this workspace.` },
    });
    expect(invited.status).toBe(400);
    expect(await invited.json()).toMatchObject({
      error: { message: `${email} is already invited to this workspace.` },
    });
  });

  test("Managers invite Managers, Editors and Viewers; Editors and Viewers invite no one", async () => {
    const acme = await api.createWorkspace("Acme");
    const manager = await acme.addMember("manager");
    const editor = await acme.addMember("editor");
    const viewer = await acme.addMember("viewer");
    const invite = (who: typeof manager, role: string) =>
      who.post("/v1/invitations", { email: testEmail(), role }).then((r) => r.status);

    expect(await invite(manager, "manager")).toBe(201);
    expect(await invite(manager, "editor")).toBe(201);
    expect(await invite(manager, "viewer")).toBe(201);
    // Account roles aren't Workspace Roles: no one is invited as an Owner or Admin.
    expect(await invite(acme.owner, "owner")).toBe(400);
    expect(await invite(acme.owner, "admin")).toBe(400);
    expect(await invite(editor, "editor")).toBe(403);
    expect(await invite(viewer, "viewer")).toBe(403);
  });

  test("an invitation needs a verified email: a password sign-up with that address can't accept it", async () => {
    const acme = await api.createWorkspace("Acme");
    const email = testEmail();
    const invited = await acme.owner.post("/v1/invitations", { email, role: "editor" });
    const { invitationId } = (await invited.json()) as { invitationId: string };

    const impostor = await api.signUp(email);
    expect((await impostor.post(`/v1/invitations/${invitationId}/accept`)).status).toBe(403);
  });

  test("someone who signed up with a password verifies their email with a magic link, then accepts", async () => {
    const acme = await api.createWorkspace("Acme");
    const email = testEmail("kim");
    const invited = await acme.owner.post("/v1/invitations", { email, role: "editor" });
    const { invitationId } = (await invited.json()) as { invitationId: string };
    const unproven = await api.signUp(email);

    const verified = await api.signInWithMagicLink(email);
    expect((await verified.post(`/v1/invitations/${invitationId}/accept`)).status).toBe(200);

    // Anyone could have set that password, so proving the address cleared it and its sessions
    // (docs/adr/0024): from now on they sign in with magic links.
    expect((await unproven.get("/v1/workspaces")).status).toBe(401);
    const withPassword = await api.fetch(new URL("/v1/auth/sign-in/email", BASE_URL), {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL },
      body: JSON.stringify({ email, password: "correct horse battery staple" }),
    });
    expect(withPassword.status).toBe(401);
  });

  test("Managers list pending invitations, oldest first; joining or cancelling takes one off", async () => {
    const acme = await api.createWorkspace("Acme");
    const manager = await acme.addMember("manager");
    const joiner = testEmail("joiner");
    const waiter = testEmail("waiter");
    const first = await manager.post("/v1/invitations", { email: joiner, role: "editor" });
    const { invitationId: joinerInvitation } = (await first.json()) as { invitationId: string };
    await manager.post("/v1/invitations", { email: waiter, role: "viewer" });

    const listed = await manager.get("/v1/invitations");
    expect(listed.status).toBe(200);
    const { invitations } = (await listed.json()) as {
      invitations: { invitationId: string; email: string; role: string; expiresAt: string }[];
    };
    expect(invitations.map(({ email, role }) => ({ email, role }))).toEqual([
      { email: joiner, role: "editor" },
      { email: waiter, role: "viewer" },
    ]);

    const joined = await api.signInWithMagicLink(joiner);
    await joined.post(`/v1/invitations/${joinerInvitation}/accept`);
    const waiting = invitations[1]!;
    expect((await manager.delete(`/v1/invitations/${waiting.invitationId}`)).status).toBe(204);

    const after = (await (await manager.get("/v1/invitations")).json()) as {
      invitations: unknown[];
    };
    expect(after.invitations).toEqual([]);
    const late = await api.signInWithMagicLink(waiter);
    expect((await late.post(`/v1/invitations/${waiting.invitationId}/accept`)).status).toBe(400);
  });

  test("Editors can't list or cancel invitations, and no one cancels another Workspace's", async () => {
    const acme = await api.createWorkspace("Acme");
    const globex = await api.createWorkspace("Globex");
    const editor = await acme.addMember("editor");
    const invited = await acme.owner.post("/v1/invitations", {
      email: testEmail(),
      role: "editor",
    });
    const { invitationId } = (await invited.json()) as { invitationId: string };

    expect((await editor.get("/v1/invitations")).status).toBe(403);
    expect((await editor.delete(`/v1/invitations/${invitationId}`)).status).toBe(403);
    expect((await globex.owner.delete(`/v1/invitations/${invitationId}`)).status).toBe(404);
    const { invitations } = (await (await acme.owner.get("/v1/invitations")).json()) as {
      invitations: { invitationId: string }[];
    };
    expect(invitations.map((i) => i.invitationId)).toEqual([invitationId]);
  });

  test("a Manager changes a member's role, and removes members", async () => {
    const acme = await api.createWorkspace("Acme");
    const manager = await acme.addMember("manager");
    const editor = await acme.addMember("editor");

    const promoted = await manager.patch(`/v1/members/${editor.memberId}`, { role: "manager" });
    expect(promoted.status).toBe(200);
    expect(await promoted.json()).toMatchObject({ memberId: editor.memberId, role: "manager" });
    expect((await acme.put("/v1/theme/footer", { value: "Acme" })).status).toBe(200);
    expect((await editor.post("/v1/publish")).status).toBe(201);

    expect((await manager.delete(`/v1/members/${editor.memberId}`)).status).toBe(204);
    expect((await editor.get("/v1/members")).status).toBe(403);
  });

  test("Editors can't change roles or remove members", async () => {
    const acme = await api.createWorkspace("Acme");
    const editor = await acme.addMember("editor");
    const other = await acme.addMember("editor");

    expect((await editor.patch(`/v1/members/${other.memberId}`, { role: "manager" })).status).toBe(
      403,
    );
    expect((await editor.delete(`/v1/members/${other.memberId}`)).status).toBe(403);
  });
});

describe("API keys", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function publishedWorkspace() {
    const acme = await api.createWorkspace("Acme");
    const exitCode = await runCli(["push", "--file", templatesFile], {
      env: { LIVERY_API_KEY: acme.apiKey, LIVERY_API_URL: BASE_URL },
      fetch: api.fetch,
      stdout: quiet,
      stderr: quiet,
    });
    expect(exitCode).toBe(0);
    for (const [slot, value] of [
      ["subject", "Booking {{ reference }}"],
      ["body", "<p>Hi {{ firstName }}</p>"],
    ]) {
      const response = await acme.put(`/v1/templates/booking.confirmed/slots/${slot}/en-US`, {
        value,
      });
      expect(response.status).toBe(200);
    }
    expect((await acme.owner.post("/v1/publish")).status).toBe(201);
    return acme;
  }

  test("an SDK key reads the published bundle and nothing else", async () => {
    const acme = await publishedWorkspace();
    const sdkKey = await acme.owner.createKey("send");
    const sdk = acme.withKey(sdkKey);

    const livery = createLivery({
      apiKey: sdkKey,
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    const email = await livery.render({ template: "booking.confirmed", data: sample });
    expect(email.version).toBe(1);

    const refusals = await Promise.all([
      sdk.get("/v1/templates/booking.confirmed"),
      sdk.put("/v1/templates/booking.confirmed", { schema: {}, sample: {} }),
      sdk.put("/v1/theme/primaryColor", { value: "#000000" }),
      sdk.post("/v1/publish"),
      sdk.get("/v1/members"),
      sdk.post("/v1/keys", { kind: "send", name: "more" }),
    ]);
    expect(refusals.map((r) => r.status)).toEqual([403, 403, 403, 403, 403, 403]);
  });

  test("only Managers create keys, SDK and CLI keys alike", async () => {
    const acme = await api.createWorkspace("Acme");
    const editor = await acme.addMember("editor");
    const manager = await acme.addMember("manager");

    expect((await editor.post("/v1/keys", { kind: "send", name: "prod" })).status).toBe(403);
    expect((await editor.post("/v1/keys", { kind: "developer", name: "laptop" })).status).toBe(403);
    expect((await manager.post("/v1/keys", { kind: "send", name: "prod" })).status).toBe(201);
    expect((await manager.post("/v1/keys", { kind: "developer", name: "laptop" })).status).toBe(
      201,
    );
  });

  test("a CLI key carries its member's current role", async () => {
    const acme = await publishedWorkspace();
    const editor = await acme.addMember("editor");
    const editorKey = acme.withKey(await acme.developerKeyOf(editor));

    expect((await editorKey.put("/v1/theme/primaryColor", { value: "#111111" })).status).toBe(200);
    expect((await editorKey.get("/v1/bundle")).status).toBe(200);
    const discard = () => editorKey.post("/v1/templates/booking.confirmed/discard");
    expect((await discard()).status).toBe(403);

    await acme.owner.patch(`/v1/members/${editor.memberId}`, { role: "manager" });
    expect((await discard()).status).toBe(200);

    await acme.owner.delete(`/v1/members/${editor.memberId}`);
    expect((await editorKey.get("/v1/bundle")).status).toBe(401);
  });

  test("API keys can't create keys or change members, even an Owner's", async () => {
    const acme = await api.createWorkspace("Acme");
    const editor = await acme.addMember("editor");

    const attempts = await Promise.all([
      acme.post("/v1/keys", { kind: "developer", name: "another" }),
      acme.post("/v1/invitations", { email: testEmail(), role: "manager" }),
      acme.patch(`/v1/members/${editor.memberId}`, { role: "manager" }),
      acme.post("/v1/workspaces", { name: "Side project" }),
    ]);
    expect(attempts.map((r) => r.status)).toEqual([403, 403, 403, 403]);
  });

  test("a key for one Workspace can't reach another, even with the other's header", async () => {
    const a = await api.createWorkspace("A");
    const b = await api.createWorkspace("B");
    await b.put("/v1/templates/b.only", { schema: {}, sample: {} });

    const response = await a.get("/v1/templates/b.only", { "livery-workspace": b.workspaceId });
    expect(response.status).toBe(404);
  });

  test("a revoked key stops working at once", async () => {
    const acme = await publishedWorkspace();
    const created = await acme.owner.post("/v1/keys", { kind: "send", name: "prod" });
    const { keyId, key } = (await created.json()) as { keyId: string; key: string };
    expect((await acme.withKey(key).get("/v1/bundle")).status).toBe(200);

    expect((await acme.owner.delete(`/v1/keys/${keyId}`)).status).toBe(204);
    const refused = await acme.withKey(key).get("/v1/bundle");
    expect(refused.status).toBe(401);
    const { keys } = (await (await acme.owner.get("/v1/keys")).json()) as {
      keys: { keyId: string }[];
    };
    expect(keys.map((k) => k.keyId)).not.toContain(keyId);
  });

  test("rotating a key returns a new one of the same type and name, and retires the old", async () => {
    const acme = await publishedWorkspace();
    const created = await acme.owner.post("/v1/keys", { kind: "send", name: "prod" });
    const old = (await created.json()) as { keyId: string; key: string };

    const rotated = await acme.owner.post(`/v1/keys/${old.keyId}/rotate`);
    expect(rotated.status).toBe(201);
    const fresh = (await rotated.json()) as {
      keyId: string;
      key: string;
      type: string;
      name: string;
    };
    expect(fresh).toMatchObject({ kind: "send", name: "prod" });
    expect(fresh.key).not.toBe(old.key);

    expect((await acme.withKey(old.key).get("/v1/bundle")).status).toBe(401);
    expect((await acme.withKey(fresh.key).get("/v1/bundle")).status).toBe(200);
  });

  test("members manage their own CLI keys; only Managers manage anyone else's", async () => {
    const acme = await api.createWorkspace("Acme");
    const editor = await acme.addMember("editor");
    await acme.developerKeyOf(editor, "mine");
    const [mine] = (
      (await (await editor.get("/v1/keys")).json()) as {
        keys: { keyId: string; memberId: string }[];
      }
    ).keys;
    expect(mine!.memberId).toBe(editor.memberId);
    const sdk = (await (
      await acme.owner.post("/v1/keys", { kind: "send", name: "prod" })
    ).json()) as {
      keyId: string;
    };

    const listed = (await (await editor.get("/v1/keys")).json()) as { keys: { keyId: string }[] };
    expect(listed.keys.map((k) => k.keyId)).toEqual([mine!.keyId]);
    expect((await editor.delete(`/v1/keys/${sdk.keyId}`)).status).toBe(403);
    expect((await editor.post(`/v1/keys/${mine!.keyId}/rotate`)).status).toBe(201);

    const all = (await (await acme.owner.get("/v1/keys")).json()) as { keys: unknown[] };
    expect(all.keys).toHaveLength(3); // the Owner's CLI key, the SDK key, the rotated CLI key
  });

  test("a key is shown once; the list shows only its first characters", async () => {
    const acme = await api.createWorkspace("Acme");
    const listed = (await (await acme.owner.get("/v1/keys")).json()) as {
      keys: { start: string }[];
    };
    expect(acme.apiKey.startsWith(listed.keys[0]!.start)).toBe(true);
    expect(JSON.stringify(listed)).not.toContain(acme.apiKey);
  });
});

describe("audit log", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  interface Event {
    memberId: string | null;
    keyId: string | null;
    method: string;
    path: string;
  }

  async function auditLog(reader: { get(path: string): Promise<Response> }): Promise<Event[]> {
    const response = await reader.get("/v1/audit");
    expect(response.status).toBe(200);
    return ((await response.json()) as { events: Event[] }).events;
  }

  test("every write is recorded with the member or key that made it, newest first", async () => {
    const acme = await api.createWorkspace("Acme");
    const editor = await acme.addMember("manager");
    const created = await editor.post("/v1/keys", { kind: "developer", name: "agent" });
    const { keyId, key } = (await created.json()) as { keyId: string; key: string };

    await editor.put("/v1/theme/primaryColor", { value: "#222222" });
    await acme.withKey(key).put("/v1/theme/textColor", { value: "#333333" });
    await editor.get("/v1/members");

    const [byKey, bySession, keyCreated] = await auditLog(acme.owner);
    expect(byKey).toMatchObject({
      memberId: editor.memberId,
      keyId,
      method: "PUT",
      path: "/v1/theme/textColor",
    });
    expect(bySession).toMatchObject({
      memberId: editor.memberId,
      keyId: null,
      method: "PUT",
      path: "/v1/theme/primaryColor",
    });
    expect(keyCreated).toMatchObject({
      memberId: editor.memberId,
      method: "POST",
      path: "/v1/keys",
    });
  });

  test("the log starts with the Workspace's creation and records joins and refusals not at all", async () => {
    const acme = await api.createWorkspace("Acme");
    const editor = await acme.addMember("editor");
    await editor.post("/v1/publish"); // refused: not recorded

    const events = await auditLog(acme.owner);
    expect(events.map((e) => `${e.method} ${e.path}`).toReversed()).toEqual([
      "POST /v1/workspaces",
      "POST /v1/keys",
      "POST /v1/invitations",
      expect.stringMatching(/^POST \/v1\/invitations\/[^/]+\/accept$/),
    ]);
    expect(events[0]!.memberId).toBe(editor.memberId);
    expect(events.at(-1)!.memberId).toBe(acme.owner.memberId);
  });

  test("only Managers read the audit log", async () => {
    const acme = await api.createWorkspace("Acme");
    const editor = await acme.addMember("editor");
    expect((await editor.get("/v1/audit")).status).toBe(403);
    expect((await (await acme.addMember("manager")).get("/v1/audit")).status).toBe(200);
  });
});

describe("sign-in rate limits", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi({ authRateLimit: true });
  });
  afterAll(() => api.close());

  /** Asks for a magic link from one visitor, as Fly's proxy reports them. */
  const askForLink = (visitorIp: string, headers: Record<string, string> = {}) =>
    api.fetch(new URL("/v1/auth/sign-in/magic-link", BASE_URL), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE_URL,
        "fly-client-ip": visitorIp,
        ...headers,
      },
      body: JSON.stringify({ email: testEmail() }),
    });

  test("count each visitor by the address Fly's proxy reports, so one can't lock out the rest", async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 10 && !statuses.includes(429); attempt++) {
      statuses.push((await askForLink("203.0.113.7")).status);
    }
    expect(statuses.at(-1)).toBe(429);
    expect(statuses.slice(0, -1).every((status) => status === 200)).toBe(true);

    expect((await askForLink("198.51.100.20")).status).toBe(200);
    // A visitor can't step around the limit with a forwarded address of their own.
    expect((await askForLink("203.0.113.7", { "x-forwarded-for": "192.0.2.99" })).status).toBe(429);
  });
});
