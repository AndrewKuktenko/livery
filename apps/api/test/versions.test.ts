import type { Bundle, BundleManifest, Version } from "@livery/contract";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const data = { firstName: "Ada" };
const BODY = "/v1/templates/booking.confirmed/slots/body/en-US";
const SUBJECT = "/v1/templates/booking.confirmed/slots/subject/en-US";

async function expectStatus(response: Promise<Response>, status: number): Promise<unknown> {
  const settled = await response;
  expect(settled.status).toBe(status);
  return settled.json();
}

async function draftAndPublish(workspace: WorkspaceSession, body: string): Promise<number> {
  await expectStatus(workspace.put(BODY, { value: body }), 200);
  const { version } = (await expectStatus(workspace.owner.post("/v1/publish"), 201)) as {
    version: number;
  };
  return version;
}

async function draftStatus(caller: { get(path: string): Promise<Response> }): Promise<unknown> {
  return expectStatus(caller.get("/v1/drafts/status"), 200);
}

describe("Versions", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function workspaceWithTemplate(): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Acme");
    await expectStatus(
      workspace.put("/v1/templates/booking.confirmed", {
        schema: { type: "object" },
        sample: { firstName: "Ada" },
      }),
      200,
    );
    await expectStatus(workspace.put(SUBJECT, { value: "Booking confirmed" }), 200);
    await expectStatus(
      workspace.put("/v1/templates/booking.confirmed/slots/preheader/en-US", { value: "Hi" }),
      200,
    );
    await expectStatus(workspace.put("/v1/theme/primaryColor", { value: "#0a7d5c" }), 200);
    return workspace;
  }

  test("each publish creates a Version with its number, author, timestamp, diff summary and check results", async () => {
    const workspace = await workspaceWithTemplate();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-05T10:00:00Z"));
    try {
      await draftAndPublish(workspace, "<p>One</p>");
    } finally {
      vi.useRealTimers();
    }

    const first = (await expectStatus(workspace.get("/v1/versions/1"), 200)) as Version;
    expect(first).toEqual({
      number: 1,
      // Published by the signed-in Owner: no key.
      author: { type: "member", id: workspace.owner.memberId, keyId: null, assistantName: null },
      createdAt: "2026-11-05T10:00:00.000Z",
      diff: {
        // From the starting point (docs/adr/0070): its Layout and the name are no change.
        added: [
          "templates/booking.confirmed",
          "templates/booking.confirmed/slots/body/en-US",
          "templates/booking.confirmed/slots/preheader/en-US",
          "templates/booking.confirmed/slots/subject/en-US",
          "theme/primaryColor",
        ],
        changed: [],
        removed: [],
        values: expect.objectContaining({
          "theme/primaryColor": { before: null, after: "#0a7d5c" },
        }),
      },
      checks: [],
      rollbackTo: null,
    });

    await draftAndPublish(workspace, "<p>Two</p>");
    const second = (await expectStatus(workspace.get("/v1/versions/2"), 200)) as Version;
    expect(second).toMatchObject({
      number: 2,
      author: first.author,
      diff: { added: [], changed: ["templates/booking.confirmed/slots/body/en-US"], removed: [] },
      rollbackTo: null,
    });
  });

  test("publishing drafts that are already published is refused, and no Version is made", async () => {
    const workspace = await workspaceWithTemplate();
    await draftAndPublish(workspace, "<p>One</p>");

    expect(await expectStatus(workspace.owner.post("/v1/publish"), 409)).toMatchObject({
      error: { code: "no_changes" },
    });
    const { versions } = (await expectStatus(workspace.get("/v1/versions"), 200)) as {
      versions: Version[];
    };
    expect(versions.map((v) => v.number)).toEqual([1]);
  });

  test("Versions can't be modified or deleted, through the API or by the app's database role", async () => {
    const workspace = await workspaceWithTemplate();
    await draftAndPublish(workspace, "<p>One</p>");
    const original = await expectStatus(workspace.get("/v1/versions/1"), 200);

    const statuses = [];
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      const response = await workspace.fetch(`${BASE_URL}/v1/versions/1`, {
        method,
        headers: { "content-type": "application/json" },
        body: method === "DELETE" ? undefined : JSON.stringify({ number: 1 }),
      });
      statuses.push(`${method} ${response.status}`);
    }
    expect(statuses).toEqual(["PUT 404", "PATCH 404", "DELETE 404"]);
    expect(await expectStatus(workspace.get("/v1/versions/1"), 200)).toEqual(original);

    const privileges = await api.catalog<{ update: boolean; delete: boolean; truncate: boolean }>(
      `select has_table_privilege(current_user, 'versions', 'UPDATE') as update,
              has_table_privilege(current_user, 'versions', 'DELETE') as delete,
              has_table_privilege(current_user, 'versions', 'TRUNCATE') as truncate`,
    );
    expect(privileges).toEqual([{ update: false, delete: false, truncate: false }]);
  });

  test("rollback creates a new Version that publishes the earlier content; history is never rewritten", async () => {
    const workspace = await workspaceWithTemplate();
    await draftAndPublish(workspace, "<p>One</p>");
    await draftAndPublish(workspace, "<p>Two</p>");
    const { versions: before } = (await expectStatus(workspace.get("/v1/versions"), 200)) as {
      versions: Version[];
    };

    const rollback = (await expectStatus(
      workspace.owner.post("/v1/versions/1/rollback"),
      201,
    )) as Version;
    expect(rollback).toMatchObject({
      number: 3,
      author: before[0]!.author,
      rollbackTo: 1,
      diff: { added: [], changed: ["templates/booking.confirmed/slots/body/en-US"], removed: [] },
      checks: before[1]!.checks,
    });

    const { versions: after } = (await expectStatus(workspace.get("/v1/versions"), 200)) as {
      versions: Version[];
    };
    expect(after.map((v) => v.number)).toEqual([3, 2, 1]);
    expect(after[0]).toEqual(rollback);
    expect(after.slice(1)).toEqual(before);

    const manifest = (await expectStatus(workspace.get("/v1/bundle"), 200)) as BundleManifest;
    expect(manifest.version).toBe(3);
    const bundle = (await expectStatus(
      workspace.get(`/v1/bundle/files/${manifest.sha256}`),
      200,
    )) as Bundle;
    expect(bundle.version).toBe(3);
    expect(bundle.default.templates["booking.confirmed"]!.locales["en-US"]!.html).toContain(
      "<p>One</p>",
    );
    expect(bundle.default.templates["booking.confirmed"]!.locales["en-US"]!.html).not.toContain(
      "<p>Two</p>",
    );
  });

  test("rollback leaves the drafts alone, so the next publish shows the rolled-back edit in its diff", async () => {
    const workspace = await workspaceWithTemplate();
    await draftAndPublish(workspace, "<p>One</p>");
    await draftAndPublish(workspace, "<p>Two</p>");
    await expectStatus(workspace.owner.post("/v1/versions/1/rollback"), 201);

    const next = (await expectStatus(workspace.owner.post("/v1/publish"), 201)) as {
      version: number;
    };
    expect(next).toEqual({ version: 4, checks: [] });
    const fourth = (await expectStatus(workspace.get("/v1/versions/4"), 200)) as Version;
    expect(fourth.diff.changed).toEqual(["templates/booking.confirmed/slots/body/en-US"]);
    expect(fourth.rollbackTo).toBeNull();
  });

  test("rollback with resetDrafts also resets the drafts to that Version, so the next publish doesn't bring the change back", async () => {
    const workspace = await workspaceWithTemplate();
    await draftAndPublish(workspace, "<p>One</p>");
    // Version 2 changes the body, adds a Slot, and sets and clears Theme fields.
    await expectStatus(workspace.put("/v1/theme/fontFamily", { value: "Georgia" }), 200);
    expect((await workspace.delete("/v1/theme/primaryColor")).ok).toBe(true);
    await expectStatus(
      workspace.put("/v1/templates/booking.confirmed/slots/note/en-US", { value: "Bad" }),
      200,
    );
    await draftAndPublish(workspace, "<p>Bad</p>");

    const rollback = (await expectStatus(
      workspace.owner.post("/v1/versions/1/rollback", { resetDrafts: true }),
      201,
    )) as Version;
    expect(rollback.rollbackTo).toBe(1);

    expect(await draftStatus(workspace)).toEqual({
      publishedVersion: 3,
      unpublishedChanges: false,
    });
    const slots = (await expectStatus(
      workspace.get("/v1/templates/booking.confirmed/slots"),
      200,
    )) as { locales: Record<string, Record<string, { value: string }>> };
    expect(slots.locales["en-US"]!.body!.value).toBe("<p>One</p>");
    expect(slots.locales["en-US"]!.note).toBeUndefined();
    const theme = (await expectStatus(workspace.get("/v1/theme"), 200)) as {
      fields: Record<string, { value: string; source: string }>;
    };
    expect(theme.fields.primaryColor).toMatchObject({ value: "#0a7d5c", source: "workspace" });
    expect(theme.fields.fontFamily!.source).toBe("default");

    // The audit log says the rollback reset the drafts.
    const { events } = (await expectStatus(workspace.owner.get("/v1/audit"), 200)) as {
      events: { path: string; body: unknown }[];
    };
    expect(events[0]).toMatchObject({
      path: "/v1/versions/1/rollback",
      body: { resetDrafts: true },
    });
  });

  test("discarding one Template's changes sets its drafts back to what's live, and nothing else", async () => {
    const workspace = await workspaceWithTemplate();
    await expectStatus(
      workspace.put("/v1/templates/welcome", { schema: { type: "object" }, sample: {} }),
      200,
    );
    await expectStatus(
      workspace.put("/v1/templates/welcome/slots/subject/en-US", { value: "Hi" }),
      200,
    );
    await expectStatus(
      workspace.put("/v1/templates/welcome/slots/body/en-US", { value: "<p>Welcome</p>" }),
      200,
    );
    await draftAndPublish(workspace, "<p>One</p>");

    // Changes to booking.confirmed: its body, a new Slot, its subject.
    await expectStatus(workspace.put(BODY, { value: "<p>Bad</p>" }), 200);
    await expectStatus(
      workspace.put("/v1/templates/booking.confirmed/slots/note/en-US", { value: "Bad" }),
      200,
    );
    await expectStatus(workspace.put(SUBJECT, { value: "Harbour's" }), 200);
    // And to what isn't booking.confirmed's: another Template and the Theme.
    await expectStatus(
      workspace.put("/v1/templates/welcome/slots/subject/en-US", { value: "Hey" }),
      200,
    );
    await expectStatus(workspace.put("/v1/theme/footer", { value: "Kept" }), 200);

    const editor = await workspace.addMember("editor");
    await expectStatus(editor.post("/v1/templates/booking.confirmed/discard"), 403);
    await expectStatus(workspace.owner.post("/v1/templates/nope/discard"), 404);

    const discarded = (await expectStatus(
      workspace.owner.post("/v1/templates/booking.confirmed/discard"),
      200,
    )) as { template: string; reset: string[] };
    expect(discarded).toEqual({
      template: "booking.confirmed",
      reset: [
        "templates/booking.confirmed/slots/body/en-US",
        "templates/booking.confirmed/slots/note/en-US",
        "templates/booking.confirmed/slots/subject/en-US",
      ],
    });

    const slots = (await expectStatus(
      workspace.get("/v1/templates/booking.confirmed/slots"),
      200,
    )) as {
      locales: Record<string, Record<string, { value: string; source: string }>>;
    };
    expect(slots.locales["en-US"]!.body!.value).toBe("<p>One</p>");
    expect(slots.locales["en-US"]!.note).toBeUndefined();
    expect(slots.locales["en-US"]!.subject!.value).not.toBe("Harbour's");
    const welcome = (await expectStatus(workspace.get("/v1/templates/welcome/slots"), 200)) as {
      locales: Record<string, Record<string, { value: string }>>;
    };
    expect(welcome.locales["en-US"]!.subject!.value).toBe("Hey");
    const theme = (await expectStatus(workspace.get("/v1/theme"), 200)) as {
      fields: Record<string, { value: string }>;
    };
    expect(theme.fields.footer!.value).toBe("Kept");

    // What's left to publish is only what wasn't discarded, and the writers of the rest stay.
    const drafts = (await expectStatus(workspace.get("/v1/drafts"), 200)) as {
      changes: { added: string[]; changed: string[]; removed: string[] };
      writers: Record<string, unknown>;
    };
    const changed = [...drafts.changes.added, ...drafts.changes.changed, ...drafts.changes.removed];
    expect(changed.toSorted()).toEqual(["templates/welcome/slots/subject/en-US", "theme/footer"]);
    expect(drafts.writers["theme/footer"]).toBeDefined();
  });

  test("restoring one Template from an earlier Version sets its drafts to that Version's, and publishes nothing", async () => {
    const workspace = await workspaceWithTemplate();
    await draftAndPublish(workspace, "<p>One</p>");
    await expectStatus(workspace.put(SUBJECT, { value: "Two's subject" }), 200);
    await draftAndPublish(workspace, "<p>Two</p>");
    await expectStatus(workspace.put("/v1/theme/footer", { value: "Kept" }), 200);

    await expectStatus(
      workspace.owner.post("/v1/templates/booking.confirmed/discard", { version: 9 }),
      404,
    );
    const restored = (await expectStatus(
      workspace.owner.post("/v1/templates/booking.confirmed/discard", { version: 1 }),
      200,
    )) as { reset: string[] };
    expect(restored.reset).toContain("templates/booking.confirmed/slots/body/en-US");

    const slots = (await expectStatus(
      workspace.get("/v1/templates/booking.confirmed/slots"),
      200,
    )) as { locales: Record<string, Record<string, { value: string }>> };
    expect(slots.locales["en-US"]!.body!.value).toBe("<p>One</p>");
    const { versions } = (await expectStatus(workspace.get("/v1/versions"), 200)) as {
      versions: Version[];
    };
    expect(versions).toHaveLength(2);
    const theme = (await expectStatus(workspace.get("/v1/theme"), 200)) as {
      fields: Record<string, { value: string }>;
    };
    expect(theme.fields.footer!.value).toBe("Kept");
  });

  test("rollback refuses the Version that is already published, and Versions that don't exist", async () => {
    const workspace = await workspaceWithTemplate();
    expect(await expectStatus(workspace.owner.post("/v1/versions/1/rollback"), 404)).toMatchObject({
      error: { code: "not_found" },
    });
    await draftAndPublish(workspace, "<p>One</p>");
    await draftAndPublish(workspace, "<p>Two</p>");

    expect(await expectStatus(workspace.owner.post("/v1/versions/2/rollback"), 409)).toMatchObject({
      error: { code: "already_published" },
    });
    await expectStatus(workspace.owner.post("/v1/versions/9/rollback"), 404);
    const { versions } = (await expectStatus(workspace.get("/v1/versions"), 200)) as {
      versions: Version[];
    };
    expect(versions).toHaveLength(2);
  });

  test("after a rollback the SDK's next poll picks up the earlier content", async () => {
    const workspace = await workspaceWithTemplate();
    await draftAndPublish(workspace, "<p>Hi {{ firstName }}, one</p>");
    const firstEtag = (await workspace.get("/v1/bundle")).headers.get("etag")!;
    await draftAndPublish(workspace, "<p>Hi {{ firstName }}, two</p>");
    const sdkKey = await workspace.sdkKey();
    const sdk = () =>
      createLivery({
        apiKey: sdkKey,
        baseUrl: BASE_URL,
        fetch: api.fetch,
        publicKeys: api.publicKeys,
        cacheDir: false,
      });
    const beforeRollback = await sdk().render({ template: "booking.confirmed", data });
    expect(beforeRollback).toMatchObject({
      html: expect.stringContaining("Hi Ada, two"),
      version: 2,
    });
    const pollerEtag = (await workspace.get("/v1/bundle")).headers.get("etag")!;

    await expectStatus(workspace.owner.post("/v1/versions/1/rollback"), 201);

    // A poller holding Version 2's ETag sees a change, and it isn't mistaken for Version 1.
    const poll = await workspace.get("/v1/bundle", { "if-none-match": pollerEtag });
    expect(poll.status).toBe(200);
    expect(poll.headers.get("etag")).not.toBe(firstEtag);
    expect(((await poll.json()) as BundleManifest).version).toBe(3);

    // A fresh SDK instance; picking up a new Version by polling is covered at the SDK seam.
    const afterRollback = await sdk().render({ template: "booking.confirmed", data });
    expect(afterRollback.html).toContain("Hi Ada, one");
    expect(afterRollback.html).not.toContain("two");
    expect(afterRollback.version).toBe(3);
  });

  test("each path in a Version's diff carries its value before and after", async () => {
    const workspace = await workspaceWithTemplate();
    await draftAndPublish(workspace, "<p>One</p>");

    await expectStatus(workspace.put("/v1/theme/textColor", { value: "#222" }), 200);
    expect((await workspace.delete("/v1/theme/primaryColor")).status).toBe(204);
    await draftAndPublish(workspace, "<p>Two</p>");

    const second = (await expectStatus(workspace.get("/v1/versions/2"), 200)) as Version;
    expect(second.diff).toEqual({
      added: ["theme/textColor"],
      changed: ["templates/booking.confirmed/slots/body/en-US"],
      removed: ["theme/primaryColor"],
      values: {
        "theme/textColor": { before: null, after: "#222" },
        "templates/booking.confirmed/slots/body/en-US": {
          before: "<p>One</p>",
          after: "<p>Two</p>",
        },
        "theme/primaryColor": { before: "#0a7d5c", after: null },
      },
    });
    const { versions } = (await expectStatus(workspace.get("/v1/versions"), 200)) as {
      versions: Version[];
    };
    expect(versions[0]!.diff).toEqual(second.diff);
  });

  test("a Workspace can't read or roll back another Workspace's Versions", async () => {
    const a = await workspaceWithTemplate();
    const b = await workspaceWithTemplate();
    await draftAndPublish(b, "<p>B one</p>");
    await draftAndPublish(b, "<p>B two</p>");

    await expectStatus(a.get("/v1/versions/1"), 404);
    expect(await expectStatus(a.get("/v1/versions"), 200)).toEqual({ versions: [] });
    await expectStatus(a.owner.post("/v1/versions/1/rollback"), 404);
    expect((await b.get("/v1/bundle")).status).toBe(200);
    expect(((await (await b.get("/v1/bundle")).json()) as BundleManifest).version).toBe(2);
  });

  describe("draft status", () => {
    test("tells whether the drafts differ from the published Version", async () => {
      const workspace = await workspaceWithTemplate();
      expect(await draftStatus(workspace)).toEqual({
        publishedVersion: null,
        unpublishedChanges: true,
      });

      await draftAndPublish(workspace, "<p>One</p>");
      expect(await draftStatus(workspace)).toEqual({
        publishedVersion: 1,
        unpublishedChanges: false,
      });

      await expectStatus(workspace.put(BODY, { value: "<p>Two</p>" }), 200);
      expect(await draftStatus(workspace)).toEqual({
        publishedVersion: 1,
        unpublishedChanges: true,
      });

      // Undoing the edit by hand leaves nothing to publish.
      await expectStatus(workspace.put(BODY, { value: "<p>One</p>" }), 200);
      expect(await draftStatus(workspace)).toEqual({
        publishedVersion: 1,
        unpublishedChanges: false,
      });
    });

    test("before the first publish, a new Workspace has nothing to publish until something changes", async () => {
      const workspace = await api.createWorkspace("Empty");
      expect(await draftStatus(workspace)).toEqual({
        publishedVersion: null,
        unpublishedChanges: false,
      });
      await expectStatus(workspace.put("/v1/theme/primaryColor", { value: "#0a7d5c" }), 200);
      expect(await draftStatus(workspace)).toEqual({
        publishedVersion: null,
        unpublishedChanges: true,
      });
    });

    test("after a rollback the drafts differ from what's published", async () => {
      const workspace = await workspaceWithTemplate();
      await draftAndPublish(workspace, "<p>One</p>");
      await draftAndPublish(workspace, "<p>Two</p>");
      await expectStatus(workspace.owner.post("/v1/versions/1/rollback"), 201);

      expect(await draftStatus(workspace)).toEqual({
        publishedVersion: 3,
        unpublishedChanges: true,
      });
    });

    test("any member and a CLI key read it; an SDK key can't", async () => {
      const workspace = await workspaceWithTemplate();
      const editor = await workspace.addMember("editor");
      const sdk = workspace.withKey(await workspace.owner.createKey("send"));

      const expected = { publishedVersion: null, unpublishedChanges: true };
      expect(await draftStatus(editor)).toEqual(expected);
      expect(await draftStatus(workspace.owner)).toEqual(expected);
      expect(await draftStatus(workspace)).toEqual(expected);
      expect((await sdk.get("/v1/drafts/status")).status).toBe(403);
    });

    test("a Workspace reads only its own status", async () => {
      const a = await workspaceWithTemplate();
      const b = await workspaceWithTemplate();
      await draftAndPublish(b, "<p>B one</p>");

      expect(await draftStatus(a)).toEqual({ publishedVersion: null, unpublishedChanges: true });
      expect(await draftStatus(b)).toEqual({ publishedVersion: 1, unpublishedChanges: false });
    });
  });
});
