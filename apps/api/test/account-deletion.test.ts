import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApi, testEmail, type Person, type TestApi } from "./harness.ts";

/**
 * Owners delete an Account, behind its name typed as a confirmation, with every Workspace in it;
 * only Owners see its plan (docs/adr/0075). Admins and pending invitations in the Account area.
 */

async function statusOf(response: Promise<Response>) {
  const settled = await response;
  const body = (await settled.json().catch(() => ({}))) as { error?: { code: string } };
  return { status: settled.status, code: body.error?.code };
}

async function json<T>(response: Promise<Response>): Promise<T> {
  const settled = await response;
  expect(settled.status).toBe(200);
  return (await settled.json()) as T;
}

type Workspace = Awaited<ReturnType<TestApi["createWorkspace"]>>;

/** Someone invited to `workspace` as a Viewer, then made an Admin of its Account. */
async function makeAdmin(workspace: Workspace): Promise<Person> {
  const viewer = await workspace.addMember("viewer");
  const { people } = await json<{ people: { userId: string; email: string }[] }>(
    workspace.owner.get(`/v1/accounts/${workspace.accountId}/people`),
  );
  const { userId } = people.find((p) => p.email === viewer.email)!;
  const made = await workspace.owner.patch(`/v1/accounts/${workspace.accountId}/people/${userId}`, {
    accountRole: "admin",
  });
  expect(made.status).toBe(200);
  return viewer;
}

async function accountName(person: Person, accountId: string): Promise<string> {
  const { accounts } = await json<{ accounts: { accountId: string; name: string }[] }>(
    person.get("/v1/accounts"),
  );
  return accounts.find((a) => a.accountId === accountId)!.name;
}

describe("deleting an Account", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("is for its Owners, signed in, who type its name", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const admin = await makeAdmin(maple);
    const editor = await maple.addMember("editor");
    const stranger = await api.signInWithMagicLink(testEmail("stranger"));
    const name = await accountName(maple.owner, maple.accountId);
    const path = `/v1/accounts/${maple.accountId}`;

    const as = (person: Person, body: unknown = { name }) =>
      statusOf(person.in("").delete(path, body));
    expect(await as(admin)).toEqual({ status: 403, code: "forbidden" });
    expect(await as(editor)).toEqual({ status: 404, code: "not_found" });
    expect(await as(stranger)).toEqual({ status: 404, code: "not_found" });
    // A developer key, even the Owner's, can't.
    const key = await maple.owner.createKey("developer", "owner's key");
    const byKey = await maple.withKey(key).fetch(new URL(path, "http://localhost"), {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    });
    expect(byKey.status).toBe(403);
    expect(await as(maple.owner, { name: `${name} and more` })).toEqual({
      status: 400,
      code: "invalid_request",
    });
    expect(await as(maple.owner, {})).toMatchObject({ status: 400 });
    expect((await as(maple.owner)).status).toBe(204);
  });

  test("deletes every Workspace in it and everything they hold; its people keep their sign-ins and other Accounts", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const harborMade = await maple.owner.post("/v1/workspaces", { name: "Harbor House" });
    const { workspaceId: harborId } = (await harborMade.json()) as { workspaceId: string };
    const editor = await maple.addMember("editor");
    const editorKey = await maple.developerKeyOf(editor);
    const sendKey = await maple.sdkKey();
    await maple.put("/v1/templates/welcome", { schema: {}, sample: {} });
    await maple.owner.post("/v1/invitations", { email: testEmail("waiting"), role: "viewer" });
    // The editor also works in another Account, which stays.
    const elsewhere = await api.createWorkspace("Elsewhere");
    const invited = await elsewhere.owner.post("/v1/invitations", {
      email: editor.email,
      role: "viewer",
    });
    const { invitationId } = (await invited.json()) as { invitationId: string };
    expect((await editor.post(`/v1/invitations/${invitationId}/accept`)).status).toBe(200);
    const name = await accountName(maple.owner, maple.accountId);

    const deleted = await maple.owner.in("").delete(`/v1/accounts/${maple.accountId}`, { name });
    expect(deleted.status).toBe(204);

    expect(await api.unfilteredAccountWorkspaces(maple.accountId)).toEqual([]);
    expect(await api.unfilteredTemplateKeys(maple.workspaceId)).toEqual([]);
    expect(await api.unfilteredTemplateKeys(harborId)).toEqual([]);
    // Sessions stay valid, with nothing of the Account in them.
    const ownerAccounts = await json<{ accounts: { accountId: string }[] }>(
      maple.owner.in("").get("/v1/accounts"),
    );
    expect(ownerAccounts.accounts.map((a) => a.accountId)).not.toContain(maple.accountId);
    const theirs = await json<{ workspaces: { workspaceId: string }[] }>(
      editor.in("").get("/v1/workspaces"),
    );
    expect(theirs.workspaces.map((w) => w.workspaceId)).toEqual([elsewhere.workspaceId]);
    expect((await editor.in(maple.workspaceId).get("/v1/templates")).status).toBe(403);
    expect((await editor.in(elsewhere.workspaceId).get("/v1/templates")).status).toBe(200);
    // Its keys stop working.
    expect((await maple.withKey(editorKey).get("/v1/templates")).status).toBe(401);
    expect((await maple.withKey(sendKey).get("/v1/bundle")).status).toBe(401);
  });

  test("lets go of its sending domain and each Workspace's own", async () => {
    const maple = await api.createWorkspace("Maple Court");
    expect(
      (await maple.owner.put("/v1/sending/domain", { fromAddress: "hello@maple-court.example" }))
        .status,
    ).toBe(200);
    const accountDomain = `/v1/accounts/${maple.accountId}/sending/domain`;
    expect(
      (await maple.owner.put(accountDomain, { fromAddress: "hi@maple-group.example" })).status,
    ).toBe(200);
    expect(api.identities.identities.has("maple-court.example")).toBe(true);
    const name = await accountName(maple.owner, maple.accountId);

    await maple.owner.in("").delete(`/v1/accounts/${maple.accountId}`, { name });

    expect(api.identities.identities.has("maple-court.example")).toBe(false);
    expect(api.identities.identities.has("maple-group.example")).toBe(false);
  });
});

describe("the Account's plan", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("is its Owners' to see, not its Admins'", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const admin = await makeAdmin(maple);
    const plan = `/v1/accounts/${maple.accountId}/plan`;

    expect((await maple.owner.in("").get(plan)).status).toBe(200);
    expect(await statusOf(admin.in("").get(plan))).toEqual({ status: 403, code: "forbidden" });
  });
});

describe("pending invitations in the Account area", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("are counted on each Workspace and listed with who sent them, until joined or cancelled", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const harborMade = await maple.owner.post("/v1/workspaces", { name: "Harbor House" });
    const { workspaceId: harborId } = (await harborMade.json()) as { workspaceId: string };
    const ana = testEmail("ana");
    const bo = testEmail("bo");
    await maple.owner.post("/v1/invitations", { email: ana, role: "editor" });
    const second = await maple.owner.in(harborId).post("/v1/invitations", {
      email: bo,
      role: "manager",
    });
    const { invitationId: boInvitation } = (await second.json()) as { invitationId: string };

    const { workspaces } = await json<{
      workspaces: { workspaceId: string; members: number; invited: number }[];
    }>(maple.owner.in("").get(`/v1/accounts/${maple.accountId}/workspaces`));
    expect(workspaces.map(({ workspaceId, invited }) => ({ workspaceId, invited }))).toEqual(
      expect.arrayContaining([
        { workspaceId: maple.workspaceId, invited: 1 },
        { workspaceId: harborId, invited: 1 },
      ]),
    );
    const listed = await json<{ invitations: unknown[] }>(
      maple.owner.in("").get(`/v1/accounts/${maple.accountId}/invitations`),
    );
    expect(listed.invitations).toEqual([
      expect.objectContaining({
        email: ana,
        role: "editor",
        workspaceId: maple.workspaceId,
        inviter: maple.owner.email,
      }),
      expect.objectContaining({ email: bo, role: "manager", workspaceId: harborId }),
    ]);

    await maple.owner.in(harborId).delete(`/v1/invitations/${boInvitation}`);
    const after = await json<{ invitations: { email: string }[] }>(
      maple.owner.in("").get(`/v1/accounts/${maple.accountId}/invitations`),
    );
    expect(after.invitations.map((i) => i.email)).toEqual([ana]);
    const editor = await maple.addMember("editor");
    expect(
      await statusOf(editor.in("").get(`/v1/accounts/${maple.accountId}/invitations`)),
    ).toEqual({ status: 404, code: "not_found" });
  });
});
