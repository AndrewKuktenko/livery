/**
 * A platform creates a Workspace per client with one API call (spec #50, "Platforms"): an
 * Account developer key, no Workspace named, `POST /v1/workspaces {name, slug, invite?}`. The
 * Workspace starts from the Account's Theme with its common emails, and the invitation goes out
 * (docs/adr/0068).
 */
import type { CreatedApiKey } from "@livery/contract";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApi, testEmail, type TestApi, type WorkspaceSession } from "./harness.ts";

async function expectStatus(response: Promise<Response>, status: number): Promise<any> {
  const settled = await response;
  const body: unknown = await settled.json().catch(() => undefined);
  expect({ status: settled.status, body }).toMatchObject({ status });
  return body;
}

let api: TestApi;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

/** An Account key made by the Account's Owner, signed in. */
async function accountKey(ws: WorkspaceSession, kind: "developer" | "send" = "developer") {
  const created = (await expectStatus(
    ws.owner.in("").post(`/v1/accounts/${ws.accountId}/keys`, { kind, mode: "live", name: "ci" }),
    201,
  )) as CreatedApiKey;
  return ws.withKey(created.key);
}

describe("creating a Workspace by API", () => {
  test("an Account developer key creates it from the Account's Theme, with its common emails, and invites its manager", async () => {
    const ws = await api.createWorkspace("Elevated Living");
    const owner = ws.owner.in("");
    await expectStatus(
      owner.put(`/v1/accounts/${ws.accountId}/theme/primaryColor`, { value: "#0a7d5c" }),
      200,
    );
    const common = `/v1/accounts/${ws.accountId}/common-templates`;
    const made = await expectStatus(
      owner.post(common, { name: "Booking confirmed", starter: "welcome" }),
      201,
    );
    await expectStatus(owner.post(`${common}/${made.id}/publish`), 201);
    await api.jobsDone();
    const platform = await accountKey(ws);
    const email = testEmail("building-manager");

    const created = await expectStatus(
      platform.post("/v1/workspaces", {
        name: "Maple Court",
        slug: "maple-court",
        invite: { email, role: "manager" },
      }),
      201,
    );
    await api.jobsDone();

    expect(created).toEqual({
      workspaceId: expect.any(String),
      name: "Maple Court",
      slug: "maple-court",
      accountId: ws.accountId,
      invitation: expect.objectContaining({
        invitationId: expect.any(String),
        email,
        role: "manager",
      }),
    });
    const inside = owner.in(created.workspaceId);
    const { fields } = await expectStatus(inside.get("/v1/theme"), 200);
    expect(fields.primaryColor).toMatchObject({ value: "#0a7d5c" });
    const { templates } = await expectStatus(inside.get("/v1/templates"), 200);
    expect(templates.map((t: { key: string }) => t.key)).toContain(made.key);

    // The invitation's link lets them in, to this Workspace alone.
    const invited = api.outbox.findLast((mail) => mail.to === email);
    expect(invited?.text).toContain("Maple Court");
    const manager = await api.signInWithMagicLink(email);
    await expectStatus(
      manager.post(`/v1/invitations/${created.invitation.invitationId}/accept`),
      200,
    );
    const { workspaces } = await expectStatus(manager.get("/v1/workspaces"), 200);
    expect(workspaces).toEqual([
      expect.objectContaining({ workspaceId: created.workspaceId, role: "manager" }),
    ]);
  });

  test("a test Account key makes Workspaces but sends no real invitation", async () => {
    const ws = await api.createWorkspace("Elevated Living");
    const created = (await expectStatus(
      ws.owner
        .in("")
        .post(`/v1/accounts/${ws.accountId}/keys`, { kind: "developer", mode: "test", name: "ci" }),
      201,
    )) as CreatedApiKey;
    const platform = ws.withKey(created.key);
    const email = testEmail("building-manager");
    const before = api.outbox.length;

    const refused = await expectStatus(
      platform.post("/v1/workspaces", { name: "Maple Court", invite: { email, role: "manager" } }),
      403,
    );
    expect(refused.error.code).toBe("test_key");
    expect(api.outbox.slice(before).filter((mail) => mail.to === email)).toEqual([]);
    // Nothing was made, so the same Workspace can be made without the invitation.
    const made = await expectStatus(platform.post("/v1/workspaces", { name: "Maple Court" }), 201);
    expect(made).toMatchObject({ slug: "maple-court" });
  });

  test("an invitation that can't be sent leaves no Workspace behind, so trying again works", async () => {
    const email = testEmail("unlucky");
    let down = true;
    const flaky = await createTestApi({ mailFails: (mail) => down && mail.to === email });
    try {
      const ws = await flaky.createWorkspace("Elevated Living");
      const created = (await expectStatus(
        ws.owner
          .in("")
          .post(`/v1/accounts/${ws.accountId}/keys`, { kind: "developer", name: "ci" }),
        201,
      )) as CreatedApiKey;
      const platform = ws.withKey(created.key);
      const body = { name: "Maple Court", slug: "maple-court", invite: { email, role: "manager" } };

      expect((await platform.post("/v1/workspaces", body)).status).toBe(500);
      const { workspaces } = await expectStatus(
        ws.owner.in("").get(`/v1/accounts/${ws.accountId}/workspaces`),
        200,
      );
      expect(workspaces.map((w: { slug: string }) => w.slug)).not.toContain("maple-court");

      down = false;
      const made = await expectStatus(platform.post("/v1/workspaces", body), 201);
      expect(made).toMatchObject({ slug: "maple-court", invitation: { email } });
    } finally {
      await flaky.close();
    }
  });

  test("the slug is the name's when left out, and a taken one is refused", async () => {
    const ws = await api.createWorkspace("Elevated Living");
    const platform = await accountKey(ws);

    const first = await expectStatus(
      platform.post("/v1/workspaces", { name: "Harbor Lodge" }),
      201,
    );
    expect(first).toMatchObject({ slug: "harbor-lodge" });
    expect(first).not.toHaveProperty("invitation");
    const taken = await expectStatus(
      platform.post("/v1/workspaces", { name: "Another", slug: "harbor-lodge" }),
      409,
    );
    expect(taken.error.code).toBe("slug_taken");
  });

  test("only an Account developer key of an Owner or Admin: not a Workspace key, a send key, or a former Admin's", async () => {
    const ws = await api.createWorkspace("Elevated Living");
    const send = await accountKey(ws, "send");
    const workspaceKey = ws.withKey(ws.apiKey);

    expect(
      (await expectStatus(send.post("/v1/workspaces", { name: "Maple Court" }), 403)).error.code,
    ).toBe("forbidden");
    expect(
      (await expectStatus(workspaceKey.post("/v1/workspaces", { name: "Maple Court" }), 403)).error
        .code,
    ).toBe("forbidden");

    // An Admin's key stops when they stop being an Admin.
    const adminEmail = testEmail("admin");
    const admin = await api.signInWithMagicLink(adminEmail);
    const people = `/v1/accounts/${ws.accountId}/people`;
    const invite = await expectStatus(
      ws.owner.post("/v1/invitations", { email: adminEmail, role: "editor" }),
      201,
    );
    await expectStatus(admin.post(`/v1/invitations/${invite.invitationId}/accept`), 200);
    const { people: list } = await expectStatus(ws.owner.in("").get(people), 200);
    const { userId } = list.find((p: { email: string }) => p.email === adminEmail);
    await expectStatus(ws.owner.in("").patch(`${people}/${userId}`, { accountRole: "admin" }), 200);
    const { key } = (await expectStatus(
      admin.in("").post(`/v1/accounts/${ws.accountId}/keys`, {
        kind: "developer",
        mode: "live",
        name: "admin ci",
      }),
      201,
    )) as CreatedApiKey;
    const adminKey = ws.withKey(key);
    await expectStatus(adminKey.post("/v1/workspaces", { name: "Seaside Inn" }), 201);
    await expectStatus(ws.owner.in("").patch(`${people}/${userId}`, { accountRole: null }), 200);
    expect(
      (await expectStatus(adminKey.post("/v1/workspaces", { name: "Bayview" }), 401)).error.code,
    ).toBe("unauthorized");
  });

  test("other routes still need the key to name a Workspace", async () => {
    const ws = await api.createWorkspace("Elevated Living");
    const platform = await accountKey(ws);

    expect((await expectStatus(platform.get("/v1/templates"), 400)).error.code).toBe(
      "workspace_required",
    );
  });
});
