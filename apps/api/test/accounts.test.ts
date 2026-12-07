import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApi, testEmail, type Person, type TestApi } from "./harness.ts";

interface AccountRow {
  accountId: string;
  name: string;
  role: string;
}
interface WorkspaceRow {
  workspaceId: string;
  name: string;
  role: string;
  accountId: string;
  accountRole: string | null;
}

async function json<T>(response: Promise<Response>): Promise<T> {
  const settled = await response;
  expect(settled.status).toBe(200);
  return (await settled.json()) as T;
}

const accountsOf = async (person: Person) =>
  (await json<{ accounts: AccountRow[] }>(person.get("/v1/accounts"))).accounts;
const workspacesOf = async (person: Person) =>
  (await json<{ workspaces: WorkspaceRow[] }>(person.get("/v1/workspaces"))).workspaces;

/** A response's status and error code. */
async function statusOf(response: Promise<Response>) {
  const settled = await response;
  const body = (await settled.json().catch(() => ({}))) as { error?: { code: string } };
  return { status: settled.status, code: body.error?.code };
}

/** A person who joined `workspace` as a Viewer and was then made an Admin of its Account. */
async function accountAdmin(workspace: Awaited<ReturnType<TestApi["createWorkspace"]>>) {
  const viewer = await workspace.addMember("viewer");
  const { people } = await json<{ people: { userId: string; email: string }[] }>(
    workspace.owner.get(`/v1/accounts/${workspace.accountId}/people`),
  );
  const { userId } = people.find((p) => p.email === viewer.email)!;
  const made = await workspace.owner.patch(`/v1/accounts/${workspace.accountId}/people/${userId}`, {
    accountRole: "admin",
  });
  expect(made.status).toBe(200);
  return { person: viewer, userId };
}

/** A Workspace `person` creates in their Account, by its ID. */
async function create(person: Person, name: string): Promise<string> {
  const created = await person.post("/v1/workspaces", { name });
  return ((await created.json()) as { workspaceId: string }).workspaceId;
}

describe("signing up", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("creates an Account named after the person, with them as its Owner, and a first Workspace", async () => {
    const email = testEmail("ada");
    const ada = await api.signUp(email);
    const name = email.split("@")[0]!;

    const accounts = await accountsOf(ada);
    expect(accounts).toEqual([{ accountId: expect.any(String), name, role: "owner" }]);
    expect(await workspacesOf(ada)).toEqual([
      {
        workspaceId: expect.any(String),
        name,
        role: "manager",
        accountId: accounts[0]!.accountId,
        accountRole: "owner",
      },
    ]);
  });

  test("with a name, names the Account and its first Workspace after it, with a readable slug", async () => {
    const owner = await api.signUp(testEmail("lin"), undefined, "Maple Court Hotels");

    const [account] = await accountsOf(owner);
    expect(account).toMatchObject({ name: "Maple Court Hotels", role: "owner" });
    const [workspace] = await workspacesOf(owner);
    expect(workspace).toMatchObject({ name: "Maple Court Hotels", accountRole: "owner" });
    const listed = await json<{ workspaces: { name: string; slug: string }[] }>(
      owner.get(`/v1/accounts/${account!.accountId}/workspaces`),
    );
    expect(listed.workspaces).toEqual([
      expect.objectContaining({ name: "Maple Court Hotels", slug: "maple-court-hotels" }),
    ]);
  });

  test("with a magic link does the same, named after the email address", async () => {
    const email = testEmail("grace");
    const grace = await api.signInWithMagicLink(email);

    const [account] = await accountsOf(grace);
    expect(account).toMatchObject({ name: email.split("@")[0], role: "owner" });
    const [workspace] = await workspacesOf(grace);
    expect(workspace).toMatchObject({ role: "manager", accountId: account!.accountId });

    // Signing in again later makes nothing new.
    const again = await api.signInWithMagicLink(email);
    expect(await accountsOf(again)).toHaveLength(1);
    expect(await workspacesOf(again)).toHaveLength(1);
  });

  test("invited before signing up: an Account of their own with no Workspace, so the one they join is all they see", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const email = testEmail("manager");
    const invited = await maple.owner.post("/v1/invitations", { email, role: "manager" });
    const { invitationId } = (await invited.json()) as { invitationId: string };

    const lin = await api.signInWithMagicLink(email);
    const accounts = await accountsOf(lin);
    expect(accounts).toEqual([expect.objectContaining({ role: "owner" })]);
    expect(await workspacesOf(lin)).toEqual([]);
    expect((await lin.post(`/v1/invitations/${invitationId}/accept`)).status).toBe(200);

    expect(await accountsOf(lin)).toEqual(accounts);
    expect(await workspacesOf(lin)).toEqual([
      {
        workspaceId: maple.workspaceId,
        name: "Maple Court",
        role: "manager",
        accountId: maple.accountId,
        accountRole: null,
      },
    ]);
    // Their own Account makes Workspaces, whether or not they ever join one.
    const made = await lin.post("/v1/workspaces", { name: "Lin's Lodge" });
    expect(made.status).toBe(201);
    expect(await made.json()).toMatchObject({ accountId: accounts[0]!.accountId });
  });
});

describe("Workspaces in an Account", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("an Owner creates more Workspaces in their Account, and sees every one", async () => {
    const ada = await api.signUp(testEmail("ada"));
    const [account] = await accountsOf(ada);

    const created = await ada.post("/v1/workspaces", { name: "Harbor Lodge" });
    expect(created.status).toBe(201);
    const harbor = (await created.json()) as { workspaceId: string; accountId: string };
    expect(harbor.accountId).toBe(account!.accountId);
    const named = await ada.post("/v1/workspaces", {
      name: "Seaside Inn",
      accountId: account!.accountId,
    });
    expect(named.status).toBe(201);

    const listed = await json<{ workspaces: { name: string; members: number }[] }>(
      ada.get(`/v1/accounts/${account!.accountId}/workspaces`),
    );
    expect(listed.workspaces.map((w) => w.name)).toEqual([
      account!.name,
      "Harbor Lodge",
      "Seaside Inn",
    ]);
    expect(listed.workspaces.every((w) => w.members === 0)).toBe(true);
    expect((await workspacesOf(ada)).map((w) => w.role)).toEqual(["manager", "manager", "manager"]);
  });

  test("slugs are the name in lowercase words, unique within the Account: a taken one gets -2", async () => {
    const ada = await api.signUp(testEmail("ada"), undefined, "Ada's Inns & Suites");
    const [account] = await accountsOf(ada);
    const first = await create(ada, "Maple Court");
    const second = await create(ada, "Maple  Court!");
    const third = await create(ada, "maple court");
    const slugs = async (accountId: string) =>
      new Map(
        (
          await json<{ workspaces: { workspaceId: string; slug: string }[] }>(
            ada.get(`/v1/accounts/${accountId}/workspaces`),
          )
        ).workspaces.map((w) => [w.workspaceId, w.slug]),
      );
    const mine = await slugs(account!.accountId);
    expect([...mine.values()]).toContain("ada-s-inns-suites");
    expect([mine.get(first), mine.get(second), mine.get(third)]).toEqual([
      "maple-court",
      "maple-court-2",
      "maple-court-3",
    ]);
    // Another Account's Maple Court is plain maple-court too.
    const other = await api.createWorkspace("Maple Court");
    expect((await json<{ workspaceSlug: string }>(other.owner.get("/v1/me"))).workspaceSlug).toBe(
      "maple-court",
    );
  });

  test("a Manager changes the slug; a taken, malformed or ID-shaped one is refused", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const harborMade = await maple.owner.post("/v1/workspaces", { name: "Harbor Lodge" });
    const { workspaceId: harborId } = (await harborMade.json()) as { workspaceId: string };

    expect(await json(maple.owner.patch("/v1/workspace", { slug: "maple" }))).toEqual({
      workspaceId: maple.workspaceId,
      name: "Maple Court",
      slug: "maple",
    });
    expect((await json<{ workspaceSlug: string }>(maple.owner.get("/v1/me"))).workspaceSlug).toBe(
      "maple",
    );
    // An Account key now finds it by its new slug.
    const created = await maple.owner
      .in("")
      .post(`/v1/accounts/${maple.accountId}/keys`, { kind: "send", name: "app", mode: "live" });
    const { key } = (await created.json()) as { key: string };
    expect(await statusOf(maple.withKey(key).get("/v1/bundle?workspace=maple"))).toEqual({
      status: 404,
      code: "not_found",
    });

    expect(
      await statusOf(maple.owner.in(harborId).patch("/v1/workspace", { slug: "maple" })),
    ).toEqual({ status: 409, code: "slug_taken" });
    for (const slug of ["Maple Court", "-maple", "maple--court", "a".repeat(49), harborId]) {
      expect((await maple.owner.patch("/v1/workspace", { slug })).status).toBe(400);
    }
    const editor = await maple.addMember("editor");
    expect((await editor.patch("/v1/workspace", { slug: "mine" })).status).toBe(403);
  });

  test("only an Account's Owners and Admins create Workspaces", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const manager = await maple.addMember("manager");

    // A Manager of Maple's makes Workspaces only in their own Account, never in Maple's.
    const made = await manager.post("/v1/workspaces", { name: "Mine" });
    expect(made.status).toBe(201);
    expect(((await made.json()) as { accountId: string }).accountId).not.toBe(maple.accountId);
    expect(
      (await manager.post("/v1/workspaces", { name: "Mine", accountId: maple.accountId })).status,
    ).toBe(403);
    // Someone else's Account, named outright.
    const stranger = await api.signUp(testEmail("stranger"));
    expect(
      (await stranger.post("/v1/workspaces", { name: "Theirs", accountId: maple.accountId }))
        .status,
    ).toBe(403);
    // A CLI key can't, even the Owner's.
    expect((await maple.post("/v1/workspaces", { name: "By key" })).status).toBe(403);
  });

  test("someone who is an Owner or Admin of several Accounts names the Account", async () => {
    const globex = await api.createWorkspace("Globex");
    // Grace signed up on her own first, so she owns an Account; then she joins Globex's.
    const grace = await api.signInWithMagicLink(testEmail("grace"));
    const join = await globex.owner.post("/v1/invitations", { email: grace.email, role: "viewer" });
    const { invitationId } = (await join.json()) as { invitationId: string };
    expect((await grace.post(`/v1/invitations/${invitationId}/accept`)).status).toBe(200);
    const { people } = await json<{ people: { userId: string; email: string }[] }>(
      globex.owner.get(`/v1/accounts/${globex.accountId}/people`),
    );
    const graceId = people.find((p) => p.email === grace.email)!.userId;
    expect(
      (
        await globex.owner.patch(`/v1/accounts/${globex.accountId}/people/${graceId}`, {
          accountRole: "admin",
        })
      ).status,
    ).toBe(200);

    expect(await statusOf(grace.post("/v1/workspaces", { name: "Which?" }))).toEqual({
      status: 400,
      code: "invalid_request",
    });
    const named = await grace.post("/v1/workspaces", {
      name: "Globex West",
      accountId: globex.accountId,
    });
    expect(named.status).toBe(201);
  });
});

describe("Account Owners and Admins", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("an Admin acts as Manager in every Workspace of the Account without being a Member of it", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const { person } = await accountAdmin(maple);
    const harborMade = await maple.owner.post("/v1/workspaces", { name: "Harbor Lodge" });
    const { workspaceId: harborId } = (await harborMade.json()) as { workspaceId: string };
    const harbor = person.in(harborId);

    const me = await json<{ role: string; accountRole: string | null; memberId: string }>(
      harbor.get("/v1/me"),
    );
    expect(me).toMatchObject({ role: "manager", accountRole: "admin" });
    expect((await harbor.put("/v1/theme/primaryColor", { value: "#0a7d5c" })).status).toBe(200);
    expect((await harbor.post("/v1/publish")).status).toBe(201);
    expect(
      (await harbor.post("/v1/invitations", { email: testEmail("lin"), role: "editor" })).status,
    ).toBe(201);
    // A CLI key they make here acts as them.
    const made = await harbor.post("/v1/keys", { kind: "developer", name: "laptop" });
    expect(made.status).toBe(201);
    const { key } = (await made.json()) as { key: string };
    expect((await maple.withKey(key).put("/v1/theme/textColor", { value: "#111111" })).status).toBe(
      200,
    );

    // Harbor's members list names them as the Account's, with no membership to change or remove.
    const { members } = await json<{
      members: { memberId: string; email: string; role: string; accountRole: string | null }[];
    }>(harbor.get("/v1/members"));
    expect(members).toContainEqual({
      memberId: me.memberId,
      email: person.email,
      role: "manager",
      accountRole: "admin",
    });
    expect((await maple.owner.in(harborId).delete(`/v1/members/${me.memberId}`)).status).toBe(404);
    // In Maple, where they also joined as a Viewer, their Account role makes them a Manager.
    expect((await maple.put("/v1/theme/footer", { value: "Maple" })).status).toBe(200);
    expect((await person.post("/v1/publish")).status).toBe(201);
    expect(await workspacesOf(person)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ workspaceId: harborId, role: "manager", accountRole: "admin" }),
        expect.objectContaining({ workspaceId: maple.workspaceId, role: "manager" }),
      ]),
    );
  });

  test("taking away the Account role takes away every Workspace that came with it, and their keys", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const { person, userId } = await accountAdmin(maple);
    const harborMade = await maple.owner.post("/v1/workspaces", { name: "Harbor Lodge" });
    const { workspaceId: harborId } = (await harborMade.json()) as { workspaceId: string };
    const made = await person.in(harborId).post("/v1/keys", { kind: "developer", name: "laptop" });
    const { key } = (await made.json()) as { key: string };

    const unmade = await maple.owner.patch(`/v1/accounts/${maple.accountId}/people/${userId}`, {
      accountRole: null,
    });
    expect(unmade.status).toBe(200);
    expect(await unmade.json()).toMatchObject({ accountRole: null });

    expect((await person.in(harborId).get("/v1/templates")).status).toBe(403);
    expect((await maple.withKey(key).get("/v1/templates")).status).toBe(401);
    // Their own membership of Maple stays, as a Viewer again.
    expect((await workspacesOf(person)).map((w) => [w.name, w.role])).toEqual([
      ["Maple Court", "viewer"],
    ]);
    expect((await person.post("/v1/publish")).status).toBe(403);
  });

  test("Admins make Admins; only Owners make Owners; the last Owner stays one", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const { person: admin } = await accountAdmin(maple);
    const editor = await maple.addMember("editor");
    const lin = await maple.addMember("editor");
    const { people } = await json<{ people: { userId: string; email: string }[] }>(
      maple.owner.get(`/v1/accounts/${maple.accountId}/people`),
    );
    const idOf = (email: string) => people.find((p) => p.email === email)!.userId;
    const path = (email: string) => `/v1/accounts/${maple.accountId}/people/${idOf(email)}`;

    expect(await statusOf(admin.patch(path(editor.email), { accountRole: "owner" }))).toMatchObject(
      { status: 403 },
    );
    expect((await admin.patch(path(editor.email), { accountRole: "admin" })).status).toBe(200);
    expect(
      await statusOf(admin.patch(path(maple.owner.email), { accountRole: null })),
    ).toMatchObject({ status: 403 });
    expect(
      await statusOf(maple.owner.patch(path(maple.owner.email), { accountRole: "admin" })),
    ).toEqual({ status: 409, code: "last_owner" });
    expect((await maple.owner.patch(path(admin.email), { accountRole: "owner" })).status).toBe(200);
    expect((await maple.owner.patch(path(maple.owner.email), { accountRole: null })).status).toBe(
      200,
    );
    // Someone with no place in the Account can't be given a role in it.
    expect(
      (
        await admin.patch(`/v1/accounts/${maple.accountId}/people/${crypto.randomUUID()}`, {
          accountRole: "admin",
        })
      ).status,
    ).toBe(404);
    // Editors of a Workspace don't reach the Account at all.
    expect(await statusOf(lin.patch(path(lin.email), { accountRole: "owner" }))).toEqual({
      status: 404,
      code: "not_found",
    });
  });

  test("two Owners taking each other's role away at once leave one Owner", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const { person: other, userId: otherId } = await accountAdmin(maple);
    const people = `/v1/accounts/${maple.accountId}/people`;
    expect((await maple.owner.patch(`${people}/${otherId}`, { accountRole: "owner" })).status).toBe(
      200,
    );
    const { people: listed } = await json<{ people: { userId: string; email: string }[] }>(
      maple.owner.get(people),
    );
    const ownerId = listed.find((p) => p.email === maple.owner.email)!.userId;

    const answers = await Promise.all([
      statusOf(maple.owner.patch(`${people}/${otherId}`, { accountRole: "admin" })),
      statusOf(other.patch(`${people}/${ownerId}`, { accountRole: "admin" })),
    ]);
    // The second is refused: an Admin can't change an Owner, or it'd take the last Owner away.
    expect(answers.filter((a) => a.status === 200)).toHaveLength(1);
    // Whoever lost is an Admin now, so either can still read the people.
    const after = await json<{ people: { accountRole: string | null }[] }>(maple.owner.get(people));
    expect(after.people.filter((p) => p.accountRole === "owner")).toHaveLength(1);
  });

  test("the Account's people list everyone, with their Account role and their Role in each Workspace", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const editor = await maple.addMember("editor");
    const harborMade = await maple.owner.post("/v1/workspaces", { name: "Harbor Lodge" });
    const { workspaceId: harborId } = (await harborMade.json()) as { workspaceId: string };

    const { people } = await json<{
      people: { email: string; accountRole: string | null; workspaces: unknown[] }[];
    }>(maple.owner.get(`/v1/accounts/${maple.accountId}/people`));

    expect(people).toEqual([
      {
        userId: expect.any(String),
        email: maple.owner.email,
        accountRole: "owner",
        workspaces: [],
      },
      {
        userId: expect.any(String),
        email: editor.email,
        accountRole: null,
        workspaces: [{ workspaceId: maple.workspaceId, memberId: editor.memberId, role: "editor" }],
      },
    ]);
    void harborId;
  });

  test("an Owner invites someone straight in as an Account admin: joining makes them one", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const harborId = await create(maple.owner.in(""), "Harbor Lodge");
    const email = testEmail("grace");

    const invited = await maple.owner.post("/v1/invitations", {
      email,
      role: "manager",
      accountRole: "admin",
    });
    expect(invited.status).toBe(201);
    const invitation = (await invited.json()) as { invitationId: string; accountRole?: string };
    expect(invitation.accountRole).toBe("admin");
    const mail = api.outbox.findLast((m) => m.to === email)!;
    expect(mail.text).toContain("as an account admin");
    // Waiting, it's listed as what it makes them.
    const { invitations } = await json<{ invitations: { email: string; accountRole?: string }[] }>(
      maple.owner.in("").get(`/v1/accounts/${maple.accountId}/invitations`),
    );
    expect(invitations).toEqual([expect.objectContaining({ email, accountRole: "admin" })]);

    const grace = await api.signInWithMagicLink(email);
    expect((await grace.post(`/v1/invitations/${invitation.invitationId}/accept`)).status).toBe(
      200,
    );

    // An Admin of the Account: every Workspace of it, the one they never joined included.
    expect(await accountsOf(grace)).toContainEqual(
      expect.objectContaining({ accountId: maple.accountId, role: "admin" }),
    );
    expect((await grace.in(harborId).put("/v1/theme/footer", { value: "Harbor" })).status).toBe(
      200,
    );
  });

  test("only the Account's Owners and Admins invite an Account admin", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const manager = await maple.addMember("manager");
    expect(
      await statusOf(
        manager.post("/v1/invitations", {
          email: testEmail("mallory"),
          role: "manager",
          accountRole: "admin",
        }),
      ),
    ).toEqual({ status: 403, code: "forbidden" });
  });

  test("the people list says each person's name, when they gave one", async () => {
    const ada = await api.signUp(testEmail("ada"), undefined, "Ada Lovelace");
    const [account] = await accountsOf(ada);
    const { people } = await json<{ people: { email: string; name?: string }[] }>(
      ada.get(`/v1/accounts/${account!.accountId}/people`),
    );
    expect(people).toEqual([expect.objectContaining({ email: ada.email, name: "Ada Lovelace" })]);
  });

  test("an Admin removes a person from the Account: every Workspace of it, and their Account role", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const editor = await maple.addMember("editor");
    const harborId = await create(maple.owner.in(""), "Harbor Lodge");
    const invited = await maple.owner
      .in(harborId)
      .post("/v1/invitations", { email: editor.email, role: "viewer" });
    const { invitationId } = (await invited.json()) as { invitationId: string };
    expect((await editor.post(`/v1/invitations/${invitationId}/accept`)).status).toBe(200);
    const { person: admin, userId: adminId } = await accountAdmin(maple);
    const people = `/v1/accounts/${maple.accountId}/people`;
    const listed = async () =>
      (await json<{ people: { userId: string; email: string }[] }>(maple.owner.get(people))).people;
    const editorId = (await listed()).find((p) => p.email === editor.email)!.userId;

    // The Admin removes the Editor: gone from both Workspaces, and from the list.
    expect((await admin.in("").delete(`${people}/${editorId}`)).status).toBe(204);
    expect((await editor.in(harborId).get("/v1/templates")).status).toBe(403);
    expect((await editor.get("/v1/templates")).status).toBe(403);
    expect((await listed()).map((p) => p.email)).not.toContain(editor.email);
    expect(await statusOf(admin.in("").delete(`${people}/${editorId}`))).toEqual({
      status: 404,
      code: "not_found",
    });

    // Only an Owner removes an Owner, never the last one, and no one removes themselves.
    const ownerId = (await listed()).find((p) => p.email === maple.owner.email)!.userId;
    expect((await statusOf(admin.in("").delete(`${people}/${ownerId}`))).status).toBe(403);
    expect(await statusOf(admin.in("").delete(`${people}/${adminId}`))).toEqual({
      status: 409,
      code: "yourself",
    });
    expect(await statusOf(maple.owner.in("").delete(`${people}/${ownerId}`))).toEqual({
      status: 409,
      code: "yourself",
    });
    // The Owner removes the Admin: their Account role and their own membership both go.
    expect((await maple.owner.in("").delete(`${people}/${adminId}`)).status).toBe(204);
    expect(await workspacesOf(admin.in(""))).toEqual([]);
  });
});

describe("an Account admin's invitation and whoever sent it", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /** `admin` invites `email` to `maple` as an Account admin: the invitation's ID and secret. */
  async function inviteAdmin(admin: Person, email: string) {
    const invited = await admin.post("/v1/invitations", {
      email,
      role: "manager",
      accountRole: "admin",
    });
    expect(invited.status).toBe(201);
    const { invitationId } = (await invited.json()) as { invitationId: string };
    const token = new URL(
      api.outbox.findLast((m) => m.to === email)!.text.match(/https?:\/\/\S+/)![0],
    ).hash.slice(1);
    return { invitationId, token };
  }

  const join = (invitationId: string, token: string) =>
    api.fetch(new URL(`/v1/invitations/${invitationId}/join`, "http://localhost"), {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost" },
      body: JSON.stringify({ token, name: "Grace Hopper" }),
    });

  test("makes no one an Admin once its sender has lost their Account role: joining is refused", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const { person: admin, userId: adminId } = await accountAdmin(maple);
    const people = `/v1/accounts/${maple.accountId}/people`;
    const byLink = testEmail("by-link");
    const signedIn = testEmail("signed-in");
    const first = await inviteAdmin(admin, byLink);
    const second = await inviteAdmin(admin, signedIn);
    expect(
      (await maple.owner.in("").patch(`${people}/${adminId}`, { accountRole: null })).status,
    ).toBe(200);
    const message =
      "This invitation would make you an account admin, but the person who sent it no longer " +
      "manages the account. Ask the account's owner for a new invitation.";

    const joined = await join(first.invitationId, first.token);
    expect(joined.status).toBe(409);
    expect(await joined.json()).toEqual({ error: { code: "invitation_cancelled", message } });
    const grace = await api.signInWithMagicLink(signedIn);
    const accepted = await grace.post(`/v1/invitations/${second.invitationId}/accept`);
    expect(accepted.status).toBe(403);
    expect(await accepted.json()).toEqual({ error: { code: "forbidden", message } });

    const listed = await json<{ people: { email: string }[] }>(maple.owner.in("").get(people));
    expect(listed.people.map((p) => p.email)).toEqual(
      expect.not.arrayContaining([byLink, signedIn]),
    );
    expect(await accountsOf(grace)).not.toContainEqual(
      expect.objectContaining({ accountId: maple.accountId }),
    );
  });

  test("removing a person from the Account cancels the invitations they sent and the ones sent to them", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const harborId = await create(maple.owner.in(""), "Harbor Lodge");
    const { person: admin, userId: adminId } = await accountAdmin(maple);
    const editor = await maple.addMember("editor");
    const people = `/v1/accounts/${maple.accountId}/people`;
    const waiting = async () =>
      (
        await json<{ invitations: { email: string }[] }>(
          maple.owner.in("").get(`/v1/accounts/${maple.accountId}/invitations`),
        )
      ).invitations.map((i) => i.email);
    // The Admin sent two, one of them an Account admin's; the Owner sent the Editor one, and one
    // that stays.
    const asAdmin = testEmail("as-admin");
    const asViewer = testEmail("as-viewer");
    const kept = testEmail("kept");
    const adminLink = await inviteAdmin(admin, asAdmin);
    expect((await admin.post("/v1/invitations", { email: asViewer, role: "viewer" })).status).toBe(
      201,
    );
    expect(
      (
        await maple.owner
          .in(harborId)
          .post("/v1/invitations", { email: editor.email, role: "viewer" })
      ).status,
    ).toBe(201);
    expect(
      (await maple.owner.post("/v1/invitations", { email: kept, role: "viewer" })).status,
    ).toBe(201);
    expect((await waiting()).toSorted()).toEqual(
      [asAdmin, asViewer, editor.email, kept].toSorted(),
    );
    const editorId = (
      await json<{ people: { userId: string; email: string }[] }>(maple.owner.get(people))
    ).people.find((p) => p.email === editor.email)!.userId;

    expect((await maple.owner.in("").delete(`${people}/${adminId}`)).status).toBe(204);
    expect((await waiting()).toSorted()).toEqual([editor.email, kept].toSorted());
    expect((await join(adminLink.invitationId, adminLink.token)).status).toBe(409);

    expect((await maple.owner.in("").delete(`${people}/${editorId}`)).status).toBe(204);
    expect(await waiting()).toEqual([kept]);
  });
});

describe("no cross-Account reads", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("an Owner of one Account reaches none of another's Workspaces, people or Account", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const globex = await api.createWorkspace("Globex");

    expect((await maple.owner.in(globex.workspaceId).get("/v1/templates")).status).toBe(403);
    for (const path of ["workspaces", "people"]) {
      expect(await statusOf(maple.owner.get(`/v1/accounts/${globex.accountId}/${path}`))).toEqual({
        status: 404,
        code: "not_found",
      });
    }
    expect(
      (await maple.owner.get("/v1/workspaces")).status === 200 &&
        (await workspacesOf(maple.owner)).some((w) => w.accountId === globex.accountId),
    ).toBe(false);
    expect((await accountsOf(maple.owner)).map((a) => a.accountId)).toEqual([maple.accountId]);
  });
});
