/**
 * Agents and publishing (spec #1 stories 58, 61, 67, 70, 71). An agent is whatever calls the API
 * with a CLI key: the MCP server, a script, a coding agent with a shell. A signed-in person is a
 * human. Agents publish only when the Workspace allows it, never a change to a critical
 * Template, and otherwise ask for a publish that a Manager approves while signed in.
 */
import type { PublishRequest } from "@livery/contract";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const BODY = "/v1/templates/booking.confirmed/slots/body/fr";
const BODY_PATH = "templates/booking.confirmed/slots/body/fr";

async function expectStatus(response: Promise<Response>, status: number): Promise<unknown> {
  const settled = await response;
  const body: unknown = await settled.json().catch(() => undefined);
  // The body rides along so a wrong status shows the API's error.
  expect({ status: settled.status, body }).toMatchObject({ status });
  return body;
}

let api: TestApi;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

async function workspaceWithTemplate(): Promise<WorkspaceSession> {
  const workspace = await api.createWorkspace("Acme");
  for (const key of ["booking.confirmed", "password.reset"]) {
    await expectStatus(
      workspace.put(`/v1/templates/${key}`, {
        schema: { type: "object" },
        sample: { firstName: "Ada" },
      }),
      200,
    );
    await expectStatus(
      workspace.put(`/v1/templates/${key}/slots/subject/en-US`, { value: `Subject ${key}` }),
      200,
    );
    await expectStatus(
      workspace.put(`/v1/templates/${key}/slots/preheader/en-US`, { value: "See you soon" }),
      200,
    );
    await expectStatus(
      workspace.put(`/v1/templates/${key}/slots/body/en-US`, { value: "<p>Hello</p>" }),
      200,
    );
  }
  return workspace;
}

/** Published once by the Owner, `password.reset` critical, agents allowed to publish. */
async function trustingWorkspace(): Promise<WorkspaceSession> {
  const workspace = await workspaceWithTemplate();
  await expectStatus(
    workspace.owner.put("/v1/templates/password.reset/critical", { critical: true }),
    200,
  );
  await expectStatus(workspace.owner.patch("/v1/settings", { agentsMayPublish: true }), 200);
  await expectStatus(workspace.owner.post("/v1/publish"), 201);
  return workspace;
}

/** Published once by the Owner, then an agent drafts a new body. */
async function draftedByAgent(): Promise<WorkspaceSession> {
  const workspace = await workspaceWithTemplate();
  await expectStatus(
    workspace.owner.put("/v1/templates/password.reset/critical", { critical: true }),
    200,
  );
  await expectStatus(workspace.owner.post("/v1/publish"), 201);
  await expectStatus(workspace.put(BODY, { value: "<p>Hi {{ firstName }}</p>" }), 200);
  return workspace;
}

describe("agent publishing", () => {
  test("by default a CLI key can't publish, while the signed-in Owner can", async () => {
    const workspace = await workspaceWithTemplate();

    const refused = await expectStatus(workspace.post("/v1/publish"), 403);
    const published = await expectStatus(workspace.owner.post("/v1/publish"), 201);

    expect(refused).toEqual({
      error: {
        code: "agent_publish_off",
        message: expect.stringMatching(/request a publish/i),
      },
    });
    expect(published).toMatchObject({ version: 1 });
  });

  test("the setting is off by default; only a signed-in Manager turns it on, and then a CLI key publishes", async () => {
    const workspace = await workspaceWithTemplate();
    const editor = await workspace.addMember("editor");
    const manager = await workspace.addMember("manager");
    const adminKey = workspace.withKey(await manager.createKey("developer"));

    expect(await expectStatus(editor.get("/v1/settings"), 200)).toEqual({
      agentsMayPublish: false,
    });
    await expectStatus(editor.patch("/v1/settings", { agentsMayPublish: true }), 403);
    await expectStatus(adminKey.patch("/v1/settings", { agentsMayPublish: true }), 403);
    await expectStatus(workspace.patch("/v1/settings", { agentsMayPublish: true }), 403);
    expect(await expectStatus(workspace.get("/v1/settings"), 200)).toEqual({
      agentsMayPublish: false,
    });

    expect(
      await expectStatus(manager.patch("/v1/settings", { agentsMayPublish: true }), 200),
    ).toEqual({
      agentsMayPublish: true,
    });
    const published = await expectStatus(workspace.post("/v1/publish"), 201);

    expect(published).toMatchObject({ version: 1 });
    const version = (await expectStatus(workspace.get("/v1/versions/1"), 200)) as {
      author: { keyId: string | null };
    };
    expect(version.author.keyId).toEqual(expect.any(String));
  });

  test("a signed-in Manager flags a Template critical; keys and Editors can't, and a push keeps the flag", async () => {
    const workspace = await workspaceWithTemplate();
    const editor = await workspace.addMember("editor");
    const critical = "/v1/templates/password.reset/critical";

    await expectStatus(workspace.put(critical, { critical: true }), 403);
    await expectStatus(editor.put(critical, { critical: true }), 403);
    expect(
      await expectStatus(workspace.owner.put(critical, { critical: true }), 200),
    ).toMatchObject({ key: "password.reset", critical: true });
    await expectStatus(
      workspace.put("/v1/templates/password.reset", { schema: { type: "object" }, sample: {} }),
      200,
    );
    await expectStatus(
      workspace.owner.put("/v1/templates/nothing.here/critical", { critical: true }),
      404,
    );

    const { templates } = (await expectStatus(workspace.get("/v1/templates"), 200)) as {
      templates: { key: string; critical: boolean }[];
    };
    expect(templates.map((t) => ({ key: t.key, critical: t.critical }))).toEqual([
      { key: "booking.confirmed", critical: false },
      { key: "password.reset", critical: true },
    ]);
  });

  describe("with agents allowed to publish", () => {
    test("a CLI key publishes changes that leave every critical Template's email as it is", async () => {
      const workspace = await trustingWorkspace();
      await expectStatus(workspace.put(BODY, { value: "<p>Hi {{ firstName }}</p>" }), 200);

      expect(await expectStatus(workspace.post("/v1/publish"), 201)).toMatchObject({ version: 2 });
    });

    test("a CLI key's publish of drafts that are already published is refused like a person's", async () => {
      const workspace = await trustingWorkspace();

      expect(await expectStatus(workspace.post("/v1/publish"), 409)).toMatchObject({
        error: { code: "no_changes" },
      });
      const { versions } = (await expectStatus(workspace.get("/v1/versions"), 200)) as {
        versions: unknown[];
      };
      expect(versions).toHaveLength(1);
    });

    test("a CLI key never publishes a change to a critical Template's Slots, or to the Theme every Template uses", async () => {
      const workspace = await trustingWorkspace();
      await expectStatus(
        workspace.put("/v1/templates/password.reset/slots/body/fr", { value: "<p>Reset</p>" }),
        200,
      );

      const slotChange = await expectStatus(workspace.post("/v1/publish"), 403);
      await expectStatus(workspace.delete("/v1/templates/password.reset/slots/body/fr"), 204);
      await expectStatus(workspace.put("/v1/theme/footer", { value: "Click evil.example" }), 200);
      const themeChange = await expectStatus(workspace.post("/v1/publish"), 403);

      expect(slotChange).toEqual({
        error: {
          code: "critical_template",
          message: expect.stringContaining("password.reset"),
          templates: ["password.reset"],
        },
      });
      expect(themeChange).toMatchObject({
        error: { code: "critical_template", templates: ["password.reset"] },
      });
      expect(await expectStatus(workspace.get("/v1/versions"), 200)).toMatchObject({
        versions: [{ number: 1 }],
      });
      // A person still publishes it.
      await expectStatus(workspace.owner.post("/v1/publish"), 201);
    });

    test("a CLI key can't publish a critical Template's first Version, or roll one back", async () => {
      const workspace = await workspaceWithTemplate();
      await expectStatus(
        workspace.owner.put("/v1/templates/password.reset/critical", { critical: true }),
        200,
      );
      await expectStatus(workspace.owner.patch("/v1/settings", { agentsMayPublish: true }), 200);
      await expectStatus(workspace.post("/v1/publish"), 403);
      await expectStatus(workspace.owner.post("/v1/publish"), 201);
      await expectStatus(
        workspace.put("/v1/templates/password.reset/slots/body/en-US", { value: "<p>Reset</p>" }),
        200,
      );
      await expectStatus(workspace.owner.post("/v1/publish"), 201);

      const rollback = await expectStatus(workspace.post("/v1/versions/1/rollback"), 403);

      expect(rollback).toMatchObject({
        error: { code: "critical_template", templates: ["password.reset"] },
      });
    });
  });

  describe("publish requests", () => {
    test("an Editor's agent asks to publish: the request waits with its note, diff and checks, and nothing is published", async () => {
      const workspace = await draftedByAgent();
      const editor = await workspace.addMember("editor");
      const agent = workspace.withKey(await workspace.developerKeyOf(editor, "claude"));

      const request = (await expectStatus(
        agent.post("/v1/publish-requests", { note: "Greets the guest by name" }),
        201,
      )) as PublishRequest;

      expect(request).toEqual({
        requestId: expect.any(String),
        status: "pending",
        only: null,
        requestedBy: {
          type: "member",
          memberId: editor.memberId,
          keyId: expect.any(String),
          assistantName: null,
        },
        note: "Greets the guest by name",
        createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
        diff: {
          added: ["templates/booking.confirmed/slots/body/fr"],
          changed: [],
          removed: [],
          values: {
            "templates/booking.confirmed/slots/body/fr": {
              before: null,
              after: "<p>Hi {{ firstName }}</p>",
            },
          },
        },
        checks: [],
        criticalTemplates: [],
        // The body was drafted with the Owner's key, not this agent's.
        fromRequester: [],
        editedSince: [],
        version: null,
        decidedBy: null,
        decidedAt: null,
        reason: null,
      });
      expect(await expectStatus(workspace.get("/v1/publish-requests"), 200)).toEqual({
        requests: [request],
      });
      expect(await expectStatus(workspace.get("/v1/versions"), 200)).toMatchObject({
        versions: [{ number: 1 }],
      });
    });

    test("a request names the critical Templates it changes", async () => {
      const workspace = await draftedByAgent();
      await expectStatus(workspace.put("/v1/theme/footer", { value: "New footer" }), 200);

      const request = (await expectStatus(
        workspace.post("/v1/publish-requests", {}),
        201,
      )) as PublishRequest;

      expect(request.criticalTemplates).toEqual(["password.reset"]);
    });

    test("a request lists which of its changes the asking agent saved, apart from other drafts", async () => {
      const workspace = await draftedByAgent();
      await expectStatus(workspace.owner.put("/v1/theme/footer", { value: "Owner footer" }), 200);

      const request = (await expectStatus(
        workspace.post("/v1/publish-requests", {}),
        201,
      )) as PublishRequest;

      expect(request.diff.added).toEqual([BODY_PATH, "theme/footer"]);
      expect(request.fromRequester).toEqual([BODY_PATH]);
    });

    test("rejecting can discard the request's changes; drafts edited since the request stay", async () => {
      const workspace = await draftedByAgent();
      await expectStatus(workspace.put("/v1/theme/footer", { value: "Agent footer" }), 200);
      const { requestId } = (await expectStatus(
        workspace.post("/v1/publish-requests", {}),
        201,
      )) as PublishRequest;
      await expectStatus(workspace.owner.put("/v1/theme/footer", { value: "Owner footer" }), 200);

      const { requests } = (await expectStatus(workspace.get("/v1/publish-requests"), 200)) as {
        requests: PublishRequest[];
      };
      expect(requests[0]!.editedSince).toEqual(["theme/footer"]);
      const rejected = (await expectStatus(
        workspace.owner.post(`/v1/publish-requests/${requestId}/reject`, {
          reason: "Not now",
          discardChanges: true,
        }),
        200,
      )) as PublishRequest;

      expect(rejected).toMatchObject({ status: "rejected", reason: "Not now", editedSince: [] });
      const slots = (await expectStatus(
        workspace.get("/v1/templates/booking.confirmed/slots"),
        200,
      )) as { locales: Record<string, Record<string, unknown>> };
      expect(slots.locales.fr?.body).toBeUndefined();
      const theme = (await expectStatus(workspace.get("/v1/theme"), 200)) as {
        fields: Record<string, { value: string }>;
      };
      expect(theme.fields.footer!.value).toBe("Owner footer");
      const { events } = (await expectStatus(workspace.owner.get("/v1/audit"), 200)) as {
        events: { path: string; body: unknown }[];
      };
      expect(events[0]).toMatchObject({
        path: `/v1/publish-requests/${requestId}/reject`,
        body: { reason: "Not now", discardChanges: true },
      });
    });

    test("rejecting without discarding leaves every draft as it is", async () => {
      const workspace = await draftedByAgent();
      const { requestId } = (await expectStatus(
        workspace.post("/v1/publish-requests", {}),
        201,
      )) as PublishRequest;

      await expectStatus(workspace.owner.post(`/v1/publish-requests/${requestId}/reject`, {}), 200);

      expect(await expectStatus(workspace.get("/v1/drafts/status"), 200)).toEqual({
        publishedVersion: 1,
        unpublishedChanges: true,
      });
    });

    test("drafts that fail the checks can't be requested, and neither can no change at all", async () => {
      const workspace = await workspaceWithTemplate();
      await expectStatus(workspace.owner.post("/v1/publish"), 201);

      const unchanged = await expectStatus(workspace.post("/v1/publish-requests", {}), 409);
      await expectStatus(workspace.put(BODY, { value: "<p>{{ guests }}</p>" }), 200);
      const failing = await expectStatus(workspace.post("/v1/publish-requests", {}), 422);

      expect(unchanged).toMatchObject({ error: { code: "no_changes" } });
      expect(failing).toMatchObject({
        error: { code: "checks_failed", checks: [{ check: "render", level: "error" }] },
      });
      expect(await expectStatus(workspace.get("/v1/publish-requests"), 200)).toEqual({
        requests: [],
      });
    });

    test("only a signed-in Manager approves, which publishes the requested drafts in their name", async () => {
      const workspace = await draftedByAgent();
      const editor = await workspace.addMember("editor");
      const manager = await workspace.addMember("manager");
      const adminKey = workspace.withKey(await manager.createKey("developer"));
      const { requestId } = (await expectStatus(
        workspace.post("/v1/publish-requests", {}),
        201,
      )) as PublishRequest;
      const approve = `/v1/publish-requests/${requestId}/approve`;

      await expectStatus(workspace.post(approve), 403);
      await expectStatus(adminKey.post(approve), 403);
      await expectStatus(editor.post(approve), 403);
      const approved = (await expectStatus(manager.post(approve), 200)) as PublishRequest;

      expect(approved).toMatchObject({
        status: "approved",
        version: 2,
        decidedBy: { memberId: manager.memberId },
        decidedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
      });
      expect(await expectStatus(workspace.get("/v1/versions/2"), 200)).toMatchObject({
        author: { type: "member", id: manager.memberId, keyId: null },
        diff: { added: ["templates/booking.confirmed/slots/body/fr"] },
      });
      await expectStatus(manager.post(approve), 409);
    });

    test("a Manager approves even a change to a critical Template", async () => {
      const workspace = await draftedByAgent();
      await expectStatus(
        workspace.put("/v1/templates/password.reset/slots/body/en-US", { value: "<p>Reset</p>" }),
        200,
      );
      const { requestId, criticalTemplates } = (await expectStatus(
        workspace.post("/v1/publish-requests", {}),
        201,
      )) as PublishRequest;

      const approved = await expectStatus(
        workspace.owner.post(`/v1/publish-requests/${requestId}/approve`),
        200,
      );

      expect(criticalTemplates).toEqual(["password.reset"]);
      expect(approved).toMatchObject({ status: "approved", version: 2 });
    });

    test("approving one request closes another for the same drafts: they're live, and aren't published twice", async () => {
      const workspace = await draftedByAgent();
      const first = (await expectStatus(
        workspace.post("/v1/publish-requests", {}),
        201,
      )) as PublishRequest;
      const second = (await expectStatus(
        workspace.post("/v1/publish-requests", {}),
        201,
      )) as PublishRequest;
      await expectStatus(
        workspace.owner.post(`/v1/publish-requests/${first.requestId}/approve`),
        200,
      );

      const { requests } = (await expectStatus(
        workspace.owner.get("/v1/publish-requests"),
        200,
      )) as { requests: PublishRequest[] };
      expect(requests.find((r) => r.requestId === second.requestId)).toMatchObject({
        status: "approved",
        version: 2,
      });
      const refused = await expectStatus(
        workspace.owner.post(`/v1/publish-requests/${second.requestId}/approve`),
        409,
      );

      expect(refused).toMatchObject({ error: { code: "not_pending" } });
      expect(await expectStatus(workspace.get("/v1/versions"), 200)).toMatchObject({
        versions: [{ number: 2 }, { number: 1 }],
      });
    });

    test("approving after the drafts changed is refused, so a reviewer never publishes what they didn't see", async () => {
      const workspace = await draftedByAgent();
      const { requestId } = (await expectStatus(
        workspace.post("/v1/publish-requests", {}),
        201,
      )) as PublishRequest;
      await expectStatus(workspace.put(BODY, { value: "<p>Something else</p>" }), 200);

      const refused = await expectStatus(
        workspace.owner.post(`/v1/publish-requests/${requestId}/approve`),
        409,
      );

      expect(refused).toMatchObject({ error: { code: "drafts_changed" } });
      expect(await expectStatus(workspace.get("/v1/versions"), 200)).toMatchObject({
        versions: [{ number: 1 }],
      });
    });

    test("a signed-in Manager rejects a request with a reason the agent can read", async () => {
      const workspace = await draftedByAgent();
      const { requestId } = (await expectStatus(
        workspace.post("/v1/publish-requests", {}),
        201,
      )) as PublishRequest;
      const reject = `/v1/publish-requests/${requestId}/reject`;

      await expectStatus(workspace.post(reject, { reason: "no" }), 403);
      const rejected = await expectStatus(
        workspace.owner.post(reject, { reason: "Keep the old greeting" }),
        200,
      );

      expect(rejected).toMatchObject({
        status: "rejected",
        reason: "Keep the old greeting",
        version: null,
        decidedBy: { memberId: workspace.owner.memberId },
      });
      await expectStatus(workspace.owner.post(`/v1/publish-requests/${requestId}/approve`), 409);
      expect(await expectStatus(workspace.get("/v1/publish-requests?status=pending"), 200)).toEqual(
        { requests: [] },
      );
      expect(await expectStatus(workspace.get("/v1/versions"), 200)).toMatchObject({
        versions: [{ number: 1 }],
      });
    });

    test("when agents may publish, a request that changes no critical Template publishes at once", async () => {
      const workspace = await draftedByAgent();
      await expectStatus(workspace.owner.patch("/v1/settings", { agentsMayPublish: true }), 200);

      const published = (await expectStatus(
        workspace.post("/v1/publish-requests", {}),
        201,
      )) as PublishRequest;
      await expectStatus(
        workspace.put("/v1/templates/password.reset/slots/body/en-US", { value: "<p>Reset</p>" }),
        200,
      );
      const critical = (await expectStatus(
        workspace.post("/v1/publish-requests", {}),
        201,
      )) as PublishRequest;

      expect(published).toMatchObject({ status: "published", version: 2, decidedBy: null });
      expect(critical).toMatchObject({
        status: "pending",
        version: null,
        criticalTemplates: ["password.reset"],
      });
    });

    test("every agent action is in the audit log with the agent's key", async () => {
      const workspace = await draftedByAgent();
      const { keys } = (await expectStatus(workspace.get("/v1/keys"), 200)) as {
        keys: { keyId: string }[];
      };
      await expectStatus(workspace.post("/v1/publish-requests", { note: "Please" }), 201);
      await expectStatus(workspace.owner.patch("/v1/settings", { agentsMayPublish: true }), 200);
      await expectStatus(workspace.put(BODY, { value: "<p>Hello</p>" }), 200);
      await expectStatus(workspace.post("/v1/publish"), 201);

      const { events } = (await expectStatus(workspace.owner.get("/v1/audit"), 200)) as {
        events: { keyId: string | null; method: string; path: string }[];
      };

      const keyId = keys[0]!.keyId;
      expect(
        events.slice(0, 4).map((e) => ({ keyId: e.keyId, method: e.method, path: e.path })),
      ).toEqual([
        { keyId, method: "POST", path: "/v1/publish" },
        { keyId, method: "PUT", path: BODY },
        { keyId: null, method: "PATCH", path: "/v1/settings" },
        { keyId, method: "POST", path: "/v1/publish-requests" },
      ]);
    });
  });

  test("with the setting off, a CLI key can't roll back either", async () => {
    const workspace = await workspaceWithTemplate();
    await expectStatus(workspace.owner.post("/v1/publish"), 201);
    await expectStatus(workspace.put(BODY, { value: "<p>Two</p>" }), 200);
    await expectStatus(workspace.owner.post("/v1/publish"), 201);

    const refused = await expectStatus(workspace.post("/v1/versions/1/rollback"), 403);

    expect(refused).toMatchObject({ error: { code: "agent_publish_off" } });
    await expectStatus(workspace.owner.post("/v1/versions/1/rollback"), 201);
  });
});
