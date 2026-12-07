import type { ApiKey, CreatedApiKey, KeyKind, KeyMode } from "@livery/contract";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  BASE_URL,
  createTestApi,
  type Caller,
  type Member,
  type TestApi,
  type WorkspaceSession,
} from "./harness.ts";

const sample = { firstName: "Ada", reference: "B-1042", date: "12 May" };
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const MODES: KeyMode[] = ["live", "test"];

/** A response's status and error code. */
async function statusOf(response: Promise<Response>) {
  const settled = await response;
  const body = (await settled.json().catch(() => ({}))) as { error?: { code: string } };
  return { status: settled.status, code: body.error?.code };
}

async function json<T>(response: Promise<Response>, status = 200): Promise<T> {
  const settled = await response;
  const body = (await settled.json()) as T;
  expect({ status: settled.status, body }).toMatchObject({ status });
  return body;
}

async function publishIn(owner: Caller) {
  await json(
    owner.put("/v1/templates/booking.confirmed", {
      schema: {
        type: "object",
        properties: {
          firstName: { type: "string" },
          reference: { type: "string" },
          date: { type: "string" },
        },
        required: ["firstName", "reference", "date"],
      },
      sample,
    }),
  );
  for (const [slot, value] of [
    ["subject", "Booking {{ reference }}"],
    ["body", "<p>Hi {{ firstName }}</p>"],
  ]) {
    await json(owner.put(`/v1/templates/booking.confirmed/slots/${slot}/en-US`, { value }));
  }
  await json(owner.patch("/v1/settings", { agentsMayPublish: true }));
  await json(owner.post("/v1/publish"), 201);
}

/** A Workspace key made signed in, through the Workspace's Keys page. */
async function workspaceKey(member: Member, kind: KeyKind, mode: KeyMode, name = "key") {
  return json<CreatedApiKey>(member.post("/v1/keys", { kind, mode, name }), 201);
}

/** An Account key made by the Account's Owner (signed in, no Workspace named). */
async function accountKey(ws: WorkspaceSession, kind: KeyKind, mode: KeyMode, name = "key") {
  return json<CreatedApiKey>(
    ws.owner.in("").post(`/v1/accounts/${ws.accountId}/keys`, { kind, mode, name }),
    201,
  );
}

/** Another Workspace in `ws`'s Account, made by its Owner. */
async function sibling(ws: WorkspaceSession, name: string) {
  const made = await json<{ workspaceId: string }>(
    ws.owner.in("").post("/v1/workspaces", { name }),
    201,
  );
  return made.workspaceId;
}

async function slugOf(ws: WorkspaceSession, workspaceId: string): Promise<string> {
  const { workspaces } = await json<{ workspaces: { workspaceId: string; slug: string }[] }>(
    ws.owner.in("").get(`/v1/accounts/${ws.accountId}/workspaces`),
  );
  return workspaces.find((w) => w.workspaceId === workspaceId)!.slug;
}

describe("keys: send and developer, Account or Workspace, live or test", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /** A Workspace with booking.confirmed published, where agents may publish. */
  async function published(name: string, workspace?: WorkspaceSession) {
    const ws = workspace ?? (await api.createWorkspace(name));
    await publishIn(ws.owner);
    return ws;
  }

  test("a Workspace key's text says its mode, kind and Workspace, and is shown once", async () => {
    const ws = await api.createWorkspace("Acme");
    for (const kind of ["send", "developer"] as const) {
      for (const mode of MODES) {
        const created = await workspaceKey(ws.owner, kind, mode, `${mode} ${kind}`);
        expect(created.key).toMatch(
          new RegExp(`^lv_${mode}_${kind}_${ws.workspaceId}_[A-Za-z]{64}$`),
        );
        expect(created).toMatchObject({
          kind,
          mode,
          scope: "workspace",
          workspaceId: ws.workspaceId,
          memberId: kind === "developer" ? ws.owner.memberId : null,
          ownerEmail: kind === "developer" ? ws.owner.email : null,
          lastUsedAt: null,
        });
      }
    }
    const { keys } = await json<{ keys: ApiKey[] }>(ws.owner.get("/v1/keys"));
    expect(keys.map((k) => `${k.mode} ${k.kind}`)).toEqual([
      "live developer", // the harness's own key
      "live send",
      "test send",
      "live developer",
      "test developer",
    ]);
    expect(JSON.stringify(keys)).not.toMatch(/[A-Za-z]{64}/);
  });

  test.each(MODES)(
    "a %s send key reads the bundle and nothing else; it can't draft or publish",
    async (mode) => {
      const ws = await published("Acme");
      const { key } = await workspaceKey(ws.owner, "send", mode);
      const livery = createLivery({
        apiKey: key,
        baseUrl: BASE_URL,
        fetch: api.fetch,
        publicKeys: api.publicKeys,
        cacheDir: false,
      });
      expect((await livery.render({ template: "booking.confirmed", data: sample })).version).toBe(
        1,
      );
      const send = ws.withKey(key);
      expect((await send.get("/v1/bundle")).status).toBe(200);
      const refused = await Promise.all([
        send.put("/v1/theme/primaryColor", { value: "#000000" }),
        send.post("/v1/publish"),
        send.post("/v1/publish-requests", {}),
        send.post("/v1/keys", { kind: "send", name: "more" }),
      ]);
      expect(refused.map((r) => r.status)).toEqual([403, 403, 403, 403]);
    },
  );

  test.each(MODES)(
    "a %s developer key drafts and publishes as its person, and reads the bundle",
    async (mode) => {
      const ws = await published("Acme");
      const dev = ws.withKey((await workspaceKey(ws.owner, "developer", mode)).key);
      expect((await dev.put("/v1/theme/primaryColor", { value: "#123456" })).status).toBe(200);
      const published2 = await json<{ status: string }>(dev.post("/v1/publish-requests", {}), 201);
      expect(published2.status).toBe("published");
      expect((await dev.get("/v1/bundle")).status).toBe(200);
      expect((await dev.post("/v1/keys", { kind: "developer", name: "more" })).status).toBe(403);
    },
  );

  test("only Managers create Workspace keys, developer keys too", async () => {
    const ws = await api.createWorkspace("Acme");
    const editor = await ws.addMember("editor");
    const viewer = await ws.addMember("viewer");
    const manager = await ws.addMember("manager");
    const statuses = await Promise.all([
      editor.post("/v1/keys", { kind: "send", name: "prod" }),
      editor.post("/v1/keys", { kind: "developer", mode: "test", name: "laptop" }),
      viewer.post("/v1/keys", { kind: "developer", name: "laptop" }),
      manager.post("/v1/keys", { kind: "send", mode: "test", name: "staging" }),
      manager.post("/v1/keys", { kind: "developer", name: "laptop" }),
    ]);
    expect(statuses.map((r) => r.status)).toEqual([403, 403, 403, 201, 201]);
  });

  test.each(MODES)(
    "a %s Account send key names its Workspace per call, by ID or slug",
    async (mode) => {
      const ws = await published("Maple Court");
      const harborId = await sibling(ws, "Harbor Lodge");
      const created = await accountKey(ws, "send", mode);
      expect(created.key).toMatch(new RegExp(`^lv_${mode}_send_${ws.accountId}_[A-Za-z]{64}$`));
      expect(created).toMatchObject({ kind: "send", mode, scope: "account", workspaceId: null });
      const send = ws.withKey(created.key);

      expect(await statusOf(send.get("/v1/bundle"))).toEqual({
        status: 400,
        code: "workspace_required",
      });
      const byId = await json<{ workspace: string; sha256: string }>(
        send.get(`/v1/bundle?workspace=${ws.workspaceId}`),
      );
      expect(byId.workspace).toBe(ws.workspaceId);
      const slug = await slugOf(ws, ws.workspaceId);
      const bySlug = await json<{ workspace: string }>(send.get(`/v1/bundle?workspace=${slug}`));
      expect(bySlug.workspace).toBe(ws.workspaceId);
      expect(
        (await send.get(`/v1/bundle/files/${byId.sha256}?workspace=${ws.workspaceId}`)).status,
      ).toBe(200);
      // Its other Workspace has published nothing yet.
      expect(await statusOf(send.get(`/v1/bundle?workspace=${harborId}`))).toEqual({
        status: 404,
        code: "not_found",
      });
      expect((await send.put("/v1/theme/primaryColor", { value: "#000000" })).status).toBe(400);
      expect(
        (
          await send.get(`/v1/templates/booking.confirmed`, {
            "livery-workspace": ws.workspaceId,
          })
        ).status,
      ).toBe(403);
    },
  );

  test("an Account key can't name a Workspace of another Account", async () => {
    const ws = await published("Maple Court");
    const other = await published("Elsewhere");
    const otherSlug = await slugOf(other, other.workspaceId);
    for (const kind of ["send", "developer"] as const) {
      const key = ws.withKey((await accountKey(ws, kind, "live")).key);
      for (const named of [other.workspaceId, otherSlug, "no-such-workspace"]) {
        expect(await statusOf(key.get(`/v1/bundle?workspace=${named}`))).toEqual({
          status: 403,
          code: "workspace_not_in_account",
        });
      }
      expect(
        await statusOf(key.get("/v1/templates", { "livery-workspace": other.workspaceId })),
      ).toEqual({ status: 403, code: "workspace_not_in_account" });
    }
  });

  test("a Workspace key that names another Workspace is refused", async () => {
    const ws = await published("Maple Court");
    const harborId = await sibling(ws, "Harbor Lodge");
    const send = ws.withKey((await workspaceKey(ws.owner, "send", "live")).key);
    expect((await send.get(`/v1/bundle?workspace=${ws.workspaceId}`)).status).toBe(200);
    expect(await statusOf(send.get(`/v1/bundle?workspace=${harborId}`))).toEqual({
      status: 403,
      code: "workspace_mismatch",
    });
  });

  test.each(MODES)(
    "a %s Account developer key drafts and publishes in any Workspace of its Account, as its Admin",
    async (mode) => {
      const ws = await published("Maple Court");
      const harborId = await sibling(ws, "Harbor Lodge");
      await publishIn(ws.owner.in(harborId));
      const created = await accountKey(ws, "developer", mode);
      expect(created).toMatchObject({ scope: "account", ownerEmail: ws.owner.email });
      const dev = ws.withKey(created.key);

      for (const workspaceId of [ws.workspaceId, harborId]) {
        const inWs = { "livery-workspace": workspaceId };
        expect((await dev.get("/v1/templates", inWs)).status).toBe(200);
      }
      const harbor = withHeader(dev, harborId);
      expect((await harbor.put("/v1/theme/primaryColor", { value: "#123456" })).status).toBe(200);
      const request = await json<{ status: string }>(harbor.post("/v1/publish-requests", {}), 201);
      expect(request.status).toBe("published");
      expect(await statusOf(dev.get("/v1/templates"))).toEqual({
        status: 400,
        code: "workspace_required",
      });
    },
  );

  test("an Account developer key stops working when its person is no longer an Admin", async () => {
    const ws = await api.createWorkspace("Maple Court");
    const manager = await ws.addMember("manager");
    const { people } = await json<{ people: { userId: string; email: string }[] }>(
      ws.owner.get(`/v1/accounts/${ws.accountId}/people`),
    );
    const { userId } = people.find((p) => p.email === manager.email)!;
    const accountPath = `/v1/accounts/${ws.accountId}/people/${userId}`;
    await json(ws.owner.patch(accountPath, { accountRole: "admin" }));
    const made = await json<CreatedApiKey>(
      manager.in("").post(`/v1/accounts/${ws.accountId}/keys`, { kind: "developer", name: "ci" }),
      201,
    );
    const dev = withHeader(ws.withKey(made.key), ws.workspaceId);
    expect((await dev.get("/v1/templates")).status).toBe(200);

    await json(ws.owner.patch(accountPath, { accountRole: null }));
    expect((await dev.get("/v1/templates")).status).toBe(401);
  });

  test("only its person rotates a developer key: a rotated one would let someone else act as them", async () => {
    const ws = await api.createWorkspace("Maple Court");
    const manager = await ws.addMember("manager");
    const { people } = await json<{ people: { userId: string; email: string }[] }>(
      ws.owner.get(`/v1/accounts/${ws.accountId}/people`),
    );
    const { userId } = people.find((p) => p.email === manager.email)!;
    await json(
      ws.owner.patch(`/v1/accounts/${ws.accountId}/people/${userId}`, { accountRole: "admin" }),
    );
    const ownersAccountKey = await accountKey(ws, "developer", "live", "owner ci");
    const ownersWorkspaceKey = await workspaceKey(ws.owner, "developer", "live", "owner laptop");
    const admin = manager.in("");

    for (const keyId of [ownersAccountKey.keyId, ownersWorkspaceKey.keyId]) {
      expect(
        await statusOf(admin.post(`/v1/accounts/${ws.accountId}/keys/${keyId}/rotate`)),
      ).toEqual({ status: 403, code: "not_your_key" });
    }
    expect(await statusOf(manager.post(`/v1/keys/${ownersWorkspaceKey.keyId}/rotate`))).toEqual({
      status: 403,
      code: "not_your_key",
    });
    // The Owner's keys still work, and the Admin can still revoke them.
    expect((await ws.withKey(ownersWorkspaceKey.key).get("/v1/templates")).status).toBe(200);
    expect(
      (await admin.delete(`/v1/accounts/${ws.accountId}/keys/${ownersAccountKey.keyId}`)).status,
    ).toBe(204);

    // A send key has no person, so a Manager rotates it; and anyone rotates their own.
    const send = await workspaceKey(ws.owner, "send", "live", "app");
    expect((await manager.post(`/v1/keys/${send.keyId}/rotate`)).status).toBe(201);
    expect((await ws.owner.post(`/v1/keys/${ownersWorkspaceKey.keyId}/rotate`)).status).toBe(201);
  });

  test("only an Account's Owners and Admins make Account keys", async () => {
    const ws = await api.createWorkspace("Maple Court");
    const manager = await ws.addMember("manager");
    expect(
      await statusOf(
        manager.in("").post(`/v1/accounts/${ws.accountId}/keys`, { kind: "send", name: "x" }),
      ),
    ).toEqual({ status: 404, code: "not_found" });
    expect((await manager.in("").get(`/v1/accounts/${ws.accountId}/keys`)).status).toBe(404);
    // Not with a key either, an Owner's own included.
    expect(
      (await ws.post(`/v1/accounts/${ws.accountId}/keys`, { kind: "send", name: "x" })).status,
    ).toBe(403);
  });

  test("Admins see every key in the Account with when it was last used, and revoke any of them", async () => {
    const ws = await published("Maple Court");
    const harborId = await sibling(ws, "Harbor Lodge");
    const harborOwner = ws.owner.in(harborId) as Member;
    const harborSend = await json<CreatedApiKey>(
      harborOwner.post("/v1/keys", { kind: "send", name: "harbor app" }),
      201,
    );
    const accountSend = await accountKey(ws, "send", "test", "platform");
    await ws.withKey(accountSend.key).get(`/v1/bundle?workspace=${ws.workspaceId}`);

    const { keys } = await json<{ keys: ApiKey[] }>(
      ws.owner.in("").get(`/v1/accounts/${ws.accountId}/keys`),
    );
    expect(keys.map((k) => [k.name, k.scope, k.workspaceId])).toEqual([
      ["platform", "account", null],
      ["owner cli", "workspace", ws.workspaceId],
      ["harbor app", "workspace", harborId],
    ]);
    const used = keys.find((k) => k.name === "platform")!;
    expect(Date.now() - Date.parse(used.lastUsedAt!)).toBeLessThan(60_000);
    expect(keys.find((k) => k.name === "harbor app")!.lastUsedAt).toBeNull();

    // A Workspace's own key, from the Account's list.
    const revoke = (keyId: string) =>
      ws.owner.in("").delete(`/v1/accounts/${ws.accountId}/keys/${keyId}`);
    expect((await revoke(harborSend.keyId)).status).toBe(204);
    expect((await ws.withKey(harborSend.key).get("/v1/bundle")).status).toBe(401);
    expect((await revoke(accountSend.keyId)).status).toBe(204);
    expect(
      (await ws.withKey(accountSend.key).get(`/v1/bundle?workspace=${ws.workspaceId}`)).status,
    ).toBe(401);

    // Rotating keeps the kind, mode, scope and name.
    const rotated = await json<CreatedApiKey>(
      ws.owner.in("").post(`/v1/accounts/${ws.accountId}/keys/${keys[1]!.keyId}/rotate`),
      201,
    );
    expect(rotated).toMatchObject({ kind: "developer", mode: "live", name: "owner cli" });
    expect((await ws.get("/v1/templates")).status).toBe(401);

    // Another Account's key isn't in this one.
    const other = await api.createWorkspace("Elsewhere");
    const theirs = await json<{ keys: ApiKey[] }>(other.owner.get("/v1/keys"));
    expect((await revoke(theirs.keys[0]!.keyId)).status).toBe(404);
    expect((await other.get("/v1/templates")).status).toBe(200);
  });

  test("a Workspace's Keys page lists its own keys, not the Account's", async () => {
    const ws = await api.createWorkspace("Maple Court");
    await accountKey(ws, "send", "live", "platform");
    const { keys } = await json<{ keys: ApiKey[] }>(ws.owner.get("/v1/keys"));
    expect(keys.map((k) => k.name)).toEqual(["owner cli"]);
  });

  test("keys made before v3 keep working as Workspace live keys", async () => {
    const ws = await published("Acme");
    const sdk = await api.legacyKey(ws.workspaceId, "sdk");
    const cli = await api.legacyKey(ws.workspaceId, "cli", ws.owner.memberId);
    expect(sdk).toMatch(new RegExp(`^lv_sdk_${UUID}_`));

    const livery = createLivery({
      apiKey: sdk,
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    expect((await livery.render({ template: "booking.confirmed", data: sample })).version).toBe(1);
    expect((await ws.withKey(sdk).put("/v1/theme/primaryColor", { value: "#000000" })).status).toBe(
      403,
    );
    expect((await ws.withKey(cli).put("/v1/theme/primaryColor", { value: "#000000" })).status).toBe(
      200,
    );

    const { keys } = await json<{ keys: ApiKey[] }>(ws.owner.get("/v1/keys"));
    expect(
      keys.filter((k) => k.start.startsWith("lv_sdk") || k.start.startsWith("lv_cli")),
    ).toEqual([
      expect.objectContaining({ kind: "send", mode: "live", scope: "workspace" }),
      expect.objectContaining({ kind: "developer", mode: "live", scope: "workspace" }),
    ]);
  });
});

/** The same caller, naming `workspaceId` in the livery-workspace header on every call. */
function withHeader(caller: Caller & { fetch: typeof fetch }, workspaceId: string): Caller {
  const headers = { "livery-workspace": workspaceId, "content-type": "application/json" };
  const send = (method: string, path: string, body?: unknown) =>
    caller.fetch(new URL(path, BASE_URL), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return {
    get: (path) => send("GET", path),
    put: (path, body) => send("PUT", path, body),
    post: (path, body) => send("POST", path, body),
    patch: (path, body) => send("PATCH", path, body),
    delete: (path) => send("DELETE", path),
  };
}
