import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import {
  BASE_URL,
  createTestApi,
  EDITOR_URL,
  testEmail,
  type TestApi,
  type WorkspaceSession,
} from "./harness.ts";

/**
 * An invitation email's link proves the address and joins in one step (docs/adr/0075): its
 * secret, after `#`, reads the invitation and joins it, signed in or not.
 */

/** A response's status and error code. */
async function statusOf(response: Promise<Response>) {
  const settled = await response;
  const body = (await settled.json().catch(() => ({}))) as { error?: { code: string } };
  return { status: settled.status, code: body.error?.code };
}

/** A request from the editor's page with no session, or with `cookie`. */
function fromPage(api: TestApi, path: string, body: unknown, cookie?: string) {
  return api.fetch(new URL(path, BASE_URL), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: BASE_URL,
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

/** Invites `email` to `ws` and reads the ID and secret from the email's link. */
async function invite(api: TestApi, ws: WorkspaceSession, email: string, role = "editor") {
  const invited = await ws.owner.post("/v1/invitations", { email, role });
  expect(invited.status).toBe(201);
  const { invitationId } = (await invited.json()) as { invitationId: string };
  const mail = api.outbox.findLast((m) => m.to === email);
  const link = mail?.text.match(/https?:\/\/\S+/)?.[0];
  if (!link) throw new Error(`No invitation link was sent to ${email}`);
  const url = new URL(link);
  return { invitationId, token: url.hash.slice(1), link, mail };
}

/** The session cookie a response set, as a request sends it back. */
function cookieOf(response: Response): string | undefined {
  return response.headers
    .getSetCookie()
    .map((header) => header.split(";")[0]!)
    .find((cookie) => cookie.startsWith("livery.session_token="));
}

describe("an invitation link", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("of an Account admin's invitation says so, and joining with it makes them an Admin", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const email = testEmail("grace");
    const invited = await maple.owner.post("/v1/invitations", {
      email,
      role: "manager",
      accountRole: "admin",
    });
    const { invitationId } = (await invited.json()) as { invitationId: string };
    const token = new URL(
      api.outbox.findLast((m) => m.to === email)!.text.match(/https?:\/\/\S+/)![0],
    ).hash.slice(1);

    const opened = await fromPage(api, `/v1/invitations/${invitationId}/open`, { token });
    expect(await opened.json()).toMatchObject({ role: "manager", accountRole: "admin" });

    const joined = await fromPage(api, `/v1/invitations/${invitationId}/join`, {
      token,
      name: "Grace Hopper",
    });
    expect(joined.status).toBe(200);
    const { people } = (await (
      await maple.owner.in("").get(`/v1/accounts/${maple.accountId}/people`)
    ).json()) as { people: { email: string; accountRole: string | null }[] };
    expect(people).toContainEqual(expect.objectContaining({ email, accountRole: "admin" }));
  });

  test("carries a secret after # that its Workspace's Managers never see, and names who invited whom to what", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const email = testEmail("lin");

    const { invitationId, token, link, mail } = await invite(api, maple, email, "manager");

    expect(link.startsWith(`${EDITOR_URL}/invitations/${invitationId}#`)).toBe(true);
    expect(token.length).toBeGreaterThanOrEqual(40);
    expect(mail.subject).toBe("Join Maple Court on Livery");
    expect(mail.text).toContain(`${maple.owner.email} invited you to Maple Court as a Manager.`);
    const listed = await (await maple.owner.get("/v1/invitations")).text();
    expect(listed).not.toContain(token);

    const opened = await fromPage(api, `/v1/invitations/${invitationId}/open`, { token });
    expect(opened.status).toBe(200);
    expect(await opened.json()).toEqual({
      workspaceId: maple.workspaceId,
      workspaceName: "Maple Court",
      inviter: maple.owner.email,
      role: "manager",
      email,
      expiresAt: expect.any(String),
      state: "pending",
      newPerson: true,
      endsPassword: false,
      signedInAs: null,
    });
  });

  test("does nothing with the invitation's ID alone, or another invitation's secret", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const ana = await invite(api, maple, testEmail("ana"));
    const bo = await invite(api, maple, testEmail("bo"));
    const path = (what: string) => `/v1/invitations/${ana.invitationId}/${what}`;

    // A Manager lists the ID; it opens and joins nothing.
    for (const what of ["open", "join"]) {
      expect(await statusOf(fromPage(api, path(what), { token: bo.token }))).toEqual({
        status: 404,
        code: "not_found",
      });
      expect((await fromPage(api, path(what), {})).status).toBe(400);
      expect(await statusOf(maple.owner.post(path(what), { token: "x".repeat(43) }))).toEqual({
        status: 404,
        code: "not_found",
      });
    }
    expect(
      await statusOf(fromPage(api, `/v1/invitations/not-an-id/open`, { token: ana.token })),
    ).toEqual({ status: 404, code: "not_found" });
  });

  test("joins a new person in one step: their name, a proven sign-in, an empty Account of their own, and the membership", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const email = testEmail("new");
    const { invitationId, token } = await invite(api, maple, email, "editor");
    const join = `/v1/invitations/${invitationId}/join`;

    // Someone with no sign-in says their name.
    expect(await statusOf(fromPage(api, join, { token }))).toEqual({
      status: 400,
      code: "name_required",
    });
    const joined = await fromPage(api, join, { token, name: "Nia Patel" });

    expect(joined.status).toBe(200);
    expect(await joined.json()).toMatchObject({
      workspaceId: maple.workspaceId,
      email,
      role: "editor",
    });
    const nia = api.signedInBy(email, joined);
    const session = (await (await nia.get("/v1/auth/get-session")).json()) as {
      user: { email: string; name: string; emailVerified: boolean };
    };
    expect(session.user).toMatchObject({ email, name: "Nia Patel", emailVerified: true });
    const { workspaces } = (await (await nia.get("/v1/workspaces")).json()) as {
      workspaces: { workspaceId: string; role: string }[];
    };
    expect(workspaces).toEqual([
      expect.objectContaining({ workspaceId: maple.workspaceId, role: "editor" }),
    ]);
    // Their own Account, named after them, with nothing in it until they make something.
    const { accounts } = (await (await nia.get("/v1/accounts")).json()) as {
      accounts: { accountId: string; name: string; role: string }[];
    };
    expect(accounts).toEqual([{ accountId: expect.any(String), name: "Nia Patel", role: "owner" }]);
    // No second email: the invitation's link was the proof.
    expect(api.outbox.filter((m) => m.to === email)).toHaveLength(1);
  });

  test("joins someone who already signs in, in one step, signed out or signed in as them", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const harbor = await api.createWorkspace("Harbor House");
    const email = testEmail("kim");
    const kim = await api.signInWithMagicLink(email);
    await kim.signOut();

    const first = await invite(api, maple, email);
    const opened = await fromPage(api, `/v1/invitations/${first.invitationId}/open`, {
      token: first.token,
    });
    expect(await opened.json()).toMatchObject({ newPerson: false, signedInAs: null });
    const signedOut = await fromPage(api, `/v1/invitations/${first.invitationId}/join`, {
      token: first.token,
    });
    expect(signedOut.status).toBe(200);
    const again = api.signedInBy(email, signedOut);

    // Signed in as them already: they join, and keep the session they have.
    const second = await invite(api, harbor, email, "viewer");
    const cookie = cookieOf(signedOut)!;
    const signedIn = await fromPage(
      api,
      `/v1/invitations/${second.invitationId}/join`,
      { token: second.token },
      cookie,
    );
    expect(signedIn.status).toBe(200);
    expect(cookieOf(signedIn)).toBeUndefined();
    const { workspaces } = (await (await again.get("/v1/workspaces")).json()) as {
      workspaces: { name: string; role: string }[];
    };
    expect(workspaces.filter((w) => w.role !== "manager").map((w) => w.name)).toEqual([
      "Harbor House",
      "Maple Court",
    ]);
  });

  test("never lets someone who signed up with the invitee's address in: joining clears their password and sessions", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const email = testEmail("cfo");
    const impostor = await api.signUp(email, "impostor's password");
    const { invitationId, token } = await invite(api, maple, email, "manager");

    // Without the email's link, the impostor has nothing to open or join with.
    expect((await impostor.post(`/v1/invitations/${invitationId}/accept`)).status).toBe(403);
    expect((await impostor.get(`/v1/invitations/${invitationId}`)).status).toBe(403);

    // The page says the password will stop working before they join.
    const opened = await fromPage(api, `/v1/invitations/${invitationId}/open`, { token });
    expect(await opened.json()).toMatchObject({ newPerson: false, endsPassword: true });
    const joined = await fromPage(api, `/v1/invitations/${invitationId}/join`, { token });
    expect(joined.status).toBe(200);

    expect((await impostor.get("/v1/workspaces")).status).toBe(401);
    const withPassword = await api.fetch(new URL("/v1/auth/sign-in/email", BASE_URL), {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL },
      body: JSON.stringify({ email, password: "impostor's password" }),
    });
    expect(withPassword.status).toBe(401);
    const owner = api.signedInBy(email, joined);
    expect((await owner.in(maple.workspaceId).get("/v1/me")).status).toBe(200);
  });

  test("signed in as someone else, joining signs this browser in as the invitee and the other person out", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const bob = await api.signInWithMagicLink(testEmail("bob"));
    const bobCookie = bob.cookie;
    const email = testEmail("ana");
    const { invitationId, token } = await invite(api, maple, email);

    const opened = await fromPage(
      api,
      `/v1/invitations/${invitationId}/open`,
      { token },
      bobCookie,
    );
    expect(await opened.json()).toMatchObject({
      workspaceName: "Maple Court",
      signedInAs: bob.email,
    });
    const joined = await fromPage(
      api,
      `/v1/invitations/${invitationId}/join`,
      { token, name: "Ana" },
      bobCookie,
    );

    expect(joined.status).toBe(200);
    expect(cookieOf(joined)).not.toBe(bobCookie);
    expect((await bob.get("/v1/workspaces")).status).toBe(401);
    const ana = api.signedInBy(email, joined);
    expect((await ana.in(maple.workspaceId).get("/v1/me")).status).toBe(200);
  });

  test("works once: a used, cancelled or expired link joins no one and signs no one in", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const used = await invite(api, maple, testEmail("used"));
    const joinUsed = { token: used.token, name: "Used" };
    expect(
      (await fromPage(api, `/v1/invitations/${used.invitationId}/join`, joinUsed)).status,
    ).toBe(200);
    const twice = await fromPage(api, `/v1/invitations/${used.invitationId}/join`, joinUsed);
    expect({ status: twice.status, cookie: cookieOf(twice) }).toEqual({
      status: 409,
      cookie: undefined,
    });
    expect(((await twice.json()) as { error: { code: string } }).error.code).toBe(
      "invitation_accepted",
    );

    const cancelled = await invite(api, maple, testEmail("cancelled"));
    expect((await maple.owner.delete(`/v1/invitations/${cancelled.invitationId}`)).status).toBe(
      204,
    );
    expect(
      await statusOf(
        fromPage(api, `/v1/invitations/${cancelled.invitationId}/join`, {
          token: cancelled.token,
          name: "Cy",
        }),
      ),
    ).toEqual({ status: 409, code: "invitation_cancelled" });

    const late = await invite(api, maple, testEmail("late"));
    const { expiresAt } = (await (
      await fromPage(api, `/v1/invitations/${late.invitationId}/open`, { token: late.token })
    ).json()) as { expiresAt: string };
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.parse(expiresAt) + 60_000));
    try {
      const opened = await fromPage(api, `/v1/invitations/${late.invitationId}/open`, {
        token: late.token,
      });
      expect(await opened.json()).toMatchObject({ state: "expired", workspaceName: "Maple Court" });
      const joined = await fromPage(api, `/v1/invitations/${late.invitationId}/join`, {
        token: late.token,
        name: "Late",
      });
      expect({ status: joined.status, cookie: cookieOf(joined) }).toEqual({
        status: 409,
        cookie: undefined,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  test("is joined only from Livery's own pages", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const { invitationId, token } = await invite(api, maple, testEmail("framed"));

    const elsewhere = await api.fetch(new URL(`/v1/invitations/${invitationId}/join`, BASE_URL), {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ token, name: "Framed" }),
    });

    expect(elsewhere.status).toBe(403);
    expect(cookieOf(elsewhere)).toBeUndefined();
  });
});

describe("sending an invitation again", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("emails a fresh link with the same role, and the old link stops working", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const email = testEmail("resent");
    const first = await invite(api, maple, email, "viewer");

    const again = await maple.owner.post(`/v1/invitations/${first.invitationId}/resend`);

    expect(again.status).toBe(201);
    const fresh = (await again.json()) as { invitationId: string; email: string; role: string };
    expect(fresh).toMatchObject({ email, role: "viewer" });
    expect(fresh.invitationId).not.toBe(first.invitationId);
    const mails = api.outbox.filter((m) => m.to === email);
    expect(mails).toHaveLength(2);
    const link = new URL(mails[1]!.text.match(/https?:\/\/\S+/)![0]);
    expect(link.pathname).toBe(`/invitations/${fresh.invitationId}`);
    // One invitation waits, the new one.
    const listed = (await (await maple.owner.get("/v1/invitations")).json()) as {
      invitations: { invitationId: string }[];
    };
    expect(listed.invitations.map((i) => i.invitationId)).toEqual([fresh.invitationId]);
    const old = await fromPage(api, `/v1/invitations/${first.invitationId}/open`, {
      token: first.token,
    });
    expect(await old.json()).toMatchObject({ state: "cancelled" });
    const opened = await fromPage(api, `/v1/invitations/${fresh.invitationId}/open`, {
      token: link.hash.slice(1),
    });
    expect(await opened.json()).toMatchObject({ state: "pending", role: "viewer" });
  });

  test("keeps an account admin's invitation an account admin's", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const email = testEmail("admin-again");
    const invited = await maple.owner.post("/v1/invitations", {
      email,
      role: "manager",
      accountRole: "admin",
    });
    const first = (await invited.json()) as { invitationId: string };

    const again = await maple.owner.post(`/v1/invitations/${first.invitationId}/resend`);

    expect(again.status).toBe(201);
    const fresh = (await again.json()) as { invitationId: string };
    expect(fresh).toMatchObject({ email, role: "manager", accountRole: "admin" });
    const mail = api.outbox.findLast((m) => m.to === email)!;
    expect(mail.text).toContain("as an account admin");
    const token = new URL(mail.text.match(/https?:\/\/\S+/)![0]).hash.slice(1);
    const joined = await fromPage(api, `/v1/invitations/${fresh.invitationId}/join`, {
      token,
      name: "Ada Admin",
    });
    expect(joined.status).toBe(200);
    const { people } = (await (
      await maple.owner.in("").get(`/v1/accounts/${maple.accountId}/people`)
    ).json()) as { people: { email: string; accountRole: string | null }[] };
    expect(people).toContainEqual(expect.objectContaining({ email, accountRole: "admin" }));
  });

  test("is refused for an account admin's invitation unless an account owner or admin asks", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const manager = await maple.addMember("manager");
    const email = testEmail("admin-kept");
    const invited = await maple.owner.post("/v1/invitations", {
      email,
      role: "manager",
      accountRole: "admin",
    });
    const { invitationId } = (await invited.json()) as { invitationId: string };

    const again = await manager.post(`/v1/invitations/${invitationId}/resend`);

    expect(again.status).toBe(403);
    expect(((await again.json()) as { error: { message: string } }).error.message).toBe(
      "Only the account's owners and admins can send an account admin's invitation again.",
    );
    const listed = (await (await maple.owner.get("/v1/invitations")).json()) as {
      invitations: { invitationId: string }[];
    };
    expect(listed.invitations.map((i) => i.invitationId)).toEqual([invitationId]);
  });

  test("that can't be sent leaves the first link working, and can be tried again", async () => {
    const email = testEmail("unlucky");
    let down = false;
    const flaky = await createTestApi({ mailFails: (mail) => down && mail.to === email });
    try {
      const maple = await flaky.createWorkspace("Maple Court");
      const first = await invite(flaky, maple, email, "viewer");
      const path = `/v1/invitations/${first.invitationId}/resend`;

      down = true;
      expect((await maple.owner.post(path)).status).toBe(500);

      const listed = (await (await maple.owner.get("/v1/invitations")).json()) as {
        invitations: { invitationId: string }[];
      };
      expect(listed.invitations.map((i) => i.invitationId)).toEqual([first.invitationId]);
      const old = await fromPage(flaky, `/v1/invitations/${first.invitationId}/open`, {
        token: first.token,
      });
      expect(await old.json()).toMatchObject({ state: "pending" });
      down = false;
      expect((await maple.owner.post(path)).status).toBe(201);
    } finally {
      await flaky.close();
    }
  });

  test("a first invitation that can't be sent leaves nothing waiting, so inviting again works", async () => {
    const email = testEmail("unlucky");
    let down = true;
    const flaky = await createTestApi({ mailFails: (mail) => down && mail.to === email });
    try {
      const maple = await flaky.createWorkspace("Maple Court");
      const body = { email, role: "editor" };

      expect((await maple.owner.post("/v1/invitations", body)).status).toBe(500);

      const listed = (await (await maple.owner.get("/v1/invitations")).json()) as {
        invitations: unknown[];
      };
      expect(listed.invitations).toEqual([]);
      down = false;
      expect((await maple.owner.post("/v1/invitations", body)).status).toBe(201);
    } finally {
      await flaky.close();
    }
  });

  test("answers 404 for an invitation that isn't waiting in this workspace", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const other = await api.createWorkspace("Harbor Hotel");
    const { invitationId } = await invite(api, other, testEmail("elsewhere"));

    const again = await statusOf(maple.owner.post(`/v1/invitations/${invitationId}/resend`));

    expect(again).toEqual({ status: 404, code: "not_found" });
  });
});
