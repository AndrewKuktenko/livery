import {
  draftsDigest,
  selectedPaths,
  type Drafts,
  type PublishRequest,
  type Version,
} from "@livery/contract";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const welcome = "welcome";
const reset = "password.reset";
const slot = (template: string, name: string) => `/v1/templates/${template}/slots/${name}/en-US`;
const thisEmail = (template: string) => ({ only: { templates: [template] } });

async function expectStatus(response: Promise<Response>, status: number): Promise<unknown> {
  const answer = await response;
  const body: unknown = await answer.json();
  expect({ status: answer.status, body }).toMatchObject({ status });
  return body;
}

/**
 * Each email is published on its own (docs/adr/0053): Publish on an email is a Selected publish of
 * its Template, the first one included, and its history goes back one email at a time.
 */
describe("per-email publish and history", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function render(workspace: WorkspaceSession, template: string) {
    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      return await livery.render({ template, data: { firstName: "Ada" } });
    } finally {
      livery.close();
    }
  }

  /** A Workspace with two emails drafted and nothing published. */
  async function drafted(): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Acme");
    for (const template of [welcome, reset]) {
      await expectStatus(
        workspace.put(`/v1/templates/${template}`, { schema: {}, sample: { firstName: "Ada" } }),
        200,
      );
      await expectStatus(workspace.put(slot(template, "subject"), { value: `${template} 1` }), 200);
      await expectStatus(workspace.put(slot(template, "preheader"), { value: "Hi" }), 200);
      await expectStatus(workspace.put(slot(template, "body"), { value: "<p>Hello</p>" }), 200);
    }
    return workspace;
  }

  test("a new Workspace has nothing waiting to publish", async () => {
    const workspace = await api.createWorkspace("Acme");

    const drafts = (await expectStatus(workspace.get("/v1/drafts"), 200)) as Drafts;
    expect(drafts.publishedVersion).toBeNull();
    expect(drafts.changes).toMatchObject({ added: [], changed: [], removed: [] });
    expect(await expectStatus(workspace.get("/v1/drafts/status"), 200)).toEqual({
      publishedVersion: null,
      unpublishedChanges: false,
    });
  });

  test("renaming a Workspace is no change to publish: emails read its name as it is", async () => {
    const workspace = await drafted();
    await expectStatus(
      workspace.put(slot(welcome, "body"), { value: "<p>From {{ workspace.name }}</p>" }),
      200,
    );
    await expectStatus(workspace.owner.post("/v1/publish", thisEmail(welcome)), 201);

    await expectStatus(workspace.owner.patch("/v1/details", { values: { name: "Acme Inc" } }), 200);

    const drafts = (await expectStatus(workspace.get("/v1/drafts"), 200)) as Drafts;
    expect(drafts.changes.changed).toEqual([]);
    expect(drafts.changes.added.filter((path) => !path.startsWith(`templates/${reset}`))).toEqual(
      [],
    );
    // The next publish of anything takes the name as it is then.
    await expectStatus(workspace.owner.post("/v1/publish", thisEmail(reset)), 201);
    expect((await render(workspace, welcome)).html).toContain("From Acme Inc");
  });

  test("the first publish of one email takes the never-published Theme along; the details stay drafts", async () => {
    const workspace = await drafted();
    await expectStatus(workspace.put("/v1/theme/footer", { value: "Acme footer" }), 200);
    await expectStatus(
      workspace.owner.patch("/v1/details", { values: { phone: "555 0100" } }),
      200,
    );
    await expectStatus(
      workspace.put(slot(welcome, "body"), {
        value: "<p>{{ theme.footer }} / {{ workspace.phone }} / {{ workspace.name }}</p>",
      }),
      200,
    );

    expect(
      await expectStatus(workspace.owner.post("/v1/publish", thisEmail(welcome)), 201),
    ).toEqual({ version: 1, checks: [] });

    const email = await render(workspace, welcome);
    expect(email.subject).toBe("welcome 1");
    expect(email.html).toContain("Acme footer");
    expect(email.html).not.toContain("555 0100");
    expect(email.html).toContain("Acme");
    await expect(render(workspace, reset)).rejects.toThrow(/password\.reset/);
    const drafts = (await expectStatus(workspace.get("/v1/drafts"), 200)) as Drafts;
    expect(drafts.publishedVersion).toBe(1);
    expect(drafts.themePublished).toBe(true);
    expect(drafts.changes.removed).toEqual([]);
    expect(drafts.changes.changed).toEqual([]);
    expect(
      drafts.changes.added.filter((path) => !path.startsWith(`templates/${reset}`)).toSorted(),
    ).toEqual(["details/phone"]);
    expect(drafts.changes.added).toContain(`templates/${reset}`);

    // The details publish on their own.
    await expectStatus(
      workspace.owner.post("/v1/publish", {
        only: { templates: [], theme: false, layout: false, details: true },
      }),
      201,
    );
    expect((await render(workspace, welcome)).html).toContain("Acme footer / 555 0100 / Acme");
  });

  test("Drafts say the Theme was never published until a publish changes it", async () => {
    const workspace = await drafted();
    const before = (await expectStatus(workspace.get("/v1/drafts"), 200)) as Drafts;
    expect(before.themePublished).toBe(false);
    // An email published with no Brand change leaves it as it started.
    await expectStatus(workspace.owner.post("/v1/publish", thisEmail(welcome)), 201);
    expect(((await expectStatus(workspace.get("/v1/drafts"), 200)) as Drafts).themePublished).toBe(
      false,
    );
    // So the next email published takes a Brand change made since along.
    await expectStatus(workspace.put("/v1/theme/primaryColor", { value: "#0a7d5c" }), 200);
    const published = (await expectStatus(
      workspace.owner.post("/v1/publish", thisEmail(reset)),
      201,
    )) as { version: number };
    const version = (await expectStatus(
      workspace.get(`/v1/versions/${String(published.version)}`),
      200,
    )) as Version;
    expect(version.diff.added).toContain("theme/primaryColor");
    expect(((await expectStatus(workspace.get("/v1/drafts"), 200)) as Drafts).themePublished).toBe(
      true,
    );
  });

  test("an email's publish takes the details it names in detailFields, and no others", async () => {
    const workspace = await drafted();
    await expectStatus(workspace.owner.post("/v1/publish"), 201);
    await expectStatus(
      workspace.owner.patch("/v1/details", { values: { phone: "555 0100", address: "1 Elm St" } }),
      200,
    );
    await expectStatus(
      workspace.put(slot(welcome, "body"), { value: "<p>Call {{ workspace.phone }}</p>" }),
      200,
    );

    await expectStatus(
      workspace.owner.post("/v1/publish", {
        only: { templates: [welcome], detailFields: ["phone"] },
      }),
      201,
    );

    expect((await render(workspace, welcome)).html).toContain("Call 555 0100");
    const drafts = (await expectStatus(workspace.get("/v1/drafts"), 200)) as Drafts;
    expect(drafts.changes.added).toEqual(["details/address"]);
  });

  test("a publish with `expected` goes only while the chosen drafts are the ones reviewed", async () => {
    const workspace = await drafted();
    await expectStatus(workspace.owner.post("/v1/publish"), 201);
    await expectStatus(workspace.put(slot(welcome, "subject"), { value: "welcome 2" }), 200);
    const only = { templates: [welcome], theme: false, layout: false, details: false };
    const reviewed = (await expectStatus(workspace.get("/v1/drafts"), 200)) as Drafts;
    const expected = await draftsDigest(selectedPaths(reviewed.values, only));

    // A colleague saves meanwhile: the publish of what was reviewed is refused.
    await expectStatus(workspace.put(slot(welcome, "subject"), { value: "welcome 3" }), 200);
    expect(
      await expectStatus(workspace.owner.post("/v1/publish", { only, expected }), 409),
    ).toMatchObject({ error: { code: "drafts_changed" } });
    expect((await render(workspace, welcome)).subject).toBe("welcome 1");

    // Another email's edit doesn't count: only the chosen parts are compared.
    const again = (await expectStatus(workspace.get("/v1/drafts"), 200)) as Drafts;
    const now = await draftsDigest(selectedPaths(again.values, only));
    await expectStatus(workspace.put(slot(reset, "subject"), { value: "password.reset 2" }), 200);
    await expectStatus(workspace.owner.post("/v1/publish", { only, expected: now }), 201);
    expect((await render(workspace, welcome)).subject).toBe("welcome 3");
  });

  test("once the Theme is live, publishing one email leaves the Theme and details as drafts", async () => {
    const workspace = await drafted();
    await expectStatus(workspace.put("/v1/theme/footer", { value: "First footer" }), 200);
    await expectStatus(workspace.owner.post("/v1/publish"), 201);
    await expectStatus(workspace.put("/v1/theme/footer", { value: "New footer" }), 200);
    await expectStatus(
      workspace.owner.patch("/v1/details", { values: { phone: "555 0199" } }),
      200,
    );
    await expectStatus(workspace.put(slot(welcome, "subject"), { value: "welcome 2" }), 200);

    const published = (await expectStatus(
      workspace.owner.post("/v1/publish", thisEmail(welcome)),
      201,
    )) as { version: number };

    const version = (await expectStatus(
      workspace.get(`/v1/versions/${String(published.version)}`),
      200,
    )) as Version;
    expect(version.diff).toMatchObject({
      added: [],
      changed: [`templates/${welcome}/slots/subject/en-US`],
      removed: [],
    });
  });

  test("publishing email A leaves email B's newer draft unpublished", async () => {
    const workspace = await drafted();
    await expectStatus(workspace.owner.post("/v1/publish", thisEmail(welcome)), 201);
    await expectStatus(workspace.owner.post("/v1/publish", thisEmail(reset)), 201);
    await expectStatus(workspace.put(slot(welcome, "subject"), { value: "welcome 2" }), 200);
    await expectStatus(workspace.put(slot(reset, "subject"), { value: "password.reset 2" }), 200);

    await expectStatus(workspace.owner.post("/v1/publish", thisEmail(welcome)), 201);

    expect((await render(workspace, welcome)).subject).toBe("welcome 2");
    expect((await render(workspace, reset)).subject).toBe("password.reset 1");
    const drafts = (await expectStatus(workspace.get("/v1/drafts"), 200)) as Drafts;
    expect(drafts.changes.changed).toEqual([`templates/${reset}/slots/subject/en-US`]);
  });

  test("going back on one email republishes its earlier Version and nothing else", async () => {
    const workspace = await drafted();
    await expectStatus(workspace.owner.post("/v1/publish"), 201);
    await expectStatus(workspace.put(slot(welcome, "subject"), { value: "welcome 2" }), 200);
    await expectStatus(workspace.put(slot(reset, "subject"), { value: "password.reset 2" }), 200);
    await expectStatus(workspace.owner.post("/v1/publish"), 201);

    const back = (await expectStatus(
      workspace.owner.post("/v1/versions/1/rollback", { ...thisEmail(welcome), resetDrafts: true }),
      201,
    )) as Version;

    expect(back).toMatchObject({ number: 3, rollbackTo: 1 });
    expect(back.diff).toMatchObject({
      added: [],
      changed: [`templates/${welcome}/slots/subject/en-US`],
      removed: [],
    });
    expect((await render(workspace, welcome)).subject).toBe("welcome 1");
    expect((await render(workspace, reset)).subject).toBe("password.reset 2");
    // The email's draft went back with it, so its next publish doesn't bring the change back.
    const drafts = (await expectStatus(workspace.get("/v1/drafts"), 200)) as Drafts;
    expect(drafts.changes).toMatchObject({ added: [], changed: [], removed: [] });
    // Back again to what it is: nothing to do.
    expect(
      await expectStatus(workspace.owner.post("/v1/versions/3/rollback", thisEmail(welcome)), 409),
    ).toMatchObject({ error: { code: "already_published" } });
  });

  test("an Editor asks a Manager to publish one email; the Manager approves and only it goes live", async () => {
    const workspace = await drafted();
    const editor = await workspace.addMember("editor");
    expect((await editor.post("/v1/publish", thisEmail(welcome))).status).toBe(403);

    const asked = (await expectStatus(
      editor.post("/v1/publish-requests", { note: "New welcome", ...thisEmail(welcome) }),
      201,
    )) as PublishRequest;
    expect(asked).toMatchObject({
      status: "pending",
      only: { templates: [welcome], theme: false, layout: false },
      note: "New welcome",
    });
    expect(asked.diff.added.some((path) => path.startsWith(`templates/${reset}`))).toBe(false);
    // Asking again for the same email replaces the request waiting for it.
    const again = (await expectStatus(
      editor.post("/v1/publish-requests", thisEmail(welcome)),
      201,
    )) as PublishRequest;
    const { requests } = (await expectStatus(workspace.owner.get("/v1/publish-requests"), 200)) as {
      requests: PublishRequest[];
    };
    expect(requests.map(({ requestId, status }) => ({ requestId, status }))).toEqual([
      { requestId: again.requestId, status: "pending" },
      { requestId: asked.requestId, status: "superseded" },
    ]);
    // The other email's drafts may change meanwhile: approving still publishes this one.
    await expectStatus(workspace.put(slot(reset, "subject"), { value: "password.reset 2" }), 200);

    expect(
      await expectStatus(
        workspace.owner.post(`/v1/publish-requests/${again.requestId}/approve`),
        200,
      ),
    ).toMatchObject({ status: "approved", version: 1 });

    expect((await render(workspace, welcome)).subject).toBe("welcome 1");
    await expect(render(workspace, reset)).rejects.toThrow(/password\.reset/);
  });

  test("a Manager's own publish of what an Editor asked for closes the request, and tells the Editor it's live", async () => {
    const workspace = await drafted();
    const editor = await workspace.addMember("editor");
    const asked = (await expectStatus(
      editor.post("/v1/publish-requests", thisEmail(welcome)),
      201,
    )) as PublishRequest;
    const from = api.outbox.length;

    const published = (await expectStatus(
      workspace.owner.post("/v1/publish", thisEmail(welcome)),
      201,
    )) as { version: number };

    const pending = (await expectStatus(
      workspace.owner.get("/v1/publish-requests?status=pending"),
      200,
    )) as { requests: PublishRequest[] };
    expect(pending.requests).toEqual([]);
    const { requests } = (await expectStatus(workspace.owner.get("/v1/publish-requests"), 200)) as {
      requests: PublishRequest[];
    };
    expect(requests.find((r) => r.requestId === asked.requestId)).toMatchObject({
      status: "approved",
      version: published.version,
    });
    expect(
      api.outbox
        .slice(from)
        .filter((mail) => mail.to === editor.email)
        .map((mail) => mail.subject),
    ).toEqual(["Your change to Welcome is live"]);
  });

  test("going back on an email closes the requests for it: their changes are gone from the drafts", async () => {
    const workspace = await drafted();
    await expectStatus(workspace.owner.post("/v1/publish"), 201);
    await expectStatus(workspace.put(slot(welcome, "subject"), { value: "welcome 2" }), 200);
    await expectStatus(workspace.owner.post("/v1/publish", thisEmail(welcome)), 201);
    const editor = await workspace.addMember("editor");
    await expectStatus(editor.put(slot(welcome, "subject"), { value: "welcome 3" }), 200);
    const asked = (await expectStatus(
      editor.post("/v1/publish-requests", thisEmail(welcome)),
      201,
    )) as PublishRequest;
    const other = await expectStatus(editor.post("/v1/publish-requests", thisEmail(reset)), 409);
    expect(other).toMatchObject({ error: { code: "no_changes" } });

    await expectStatus(
      workspace.owner.post("/v1/versions/1/rollback", { ...thisEmail(welcome), resetDrafts: true }),
      201,
    );

    const { requests } = (await expectStatus(workspace.owner.get("/v1/publish-requests"), 200)) as {
      requests: PublishRequest[];
    };
    expect(requests.find((r) => r.requestId === asked.requestId)).toMatchObject({
      status: "superseded",
    });
  });

  test("an email's request is refused once that email's drafts change", async () => {
    const workspace = await drafted();
    const editor = await workspace.addMember("editor");
    const asked = (await expectStatus(
      editor.post("/v1/publish-requests", thisEmail(welcome)),
      201,
    )) as PublishRequest;
    await expectStatus(workspace.put(slot(welcome, "subject"), { value: "welcome 2" }), 200);

    expect(
      await expectStatus(
        workspace.owner.post(`/v1/publish-requests/${asked.requestId}/approve`),
        409,
      ),
    ).toMatchObject({ error: { code: "drafts_changed" } });
  });

  test("an earlier Version of an email previews as it was, for Compare in its history", async () => {
    const workspace = await drafted();
    await expectStatus(workspace.owner.post("/v1/publish"), 201);
    await expectStatus(workspace.put(slot(welcome, "subject"), { value: "welcome 2" }), 200);
    await expectStatus(workspace.owner.post("/v1/publish"), 201);

    const then = (await expectStatus(
      workspace.post("/v1/preview", { template: welcome, version: 1 }),
      200,
    )) as { subject: string };
    expect(then.subject).toBe("welcome 1");
    expect(
      await expectStatus(workspace.post("/v1/preview", { template: welcome, version: 9 }), 404),
    ).toMatchObject({ error: { code: "not_found" } });
  });

  test("an email can't go back to a Version it wasn't in", async () => {
    const workspace = await drafted();
    await expectStatus(workspace.owner.post("/v1/publish", thisEmail(welcome)), 201);
    await expectStatus(workspace.owner.post("/v1/publish", thisEmail(reset)), 201);

    expect(
      await expectStatus(workspace.owner.post("/v1/versions/1/rollback", thisEmail(reset)), 409),
    ).toMatchObject({ error: { code: "not_in_version" } });
    expect((await render(workspace, reset)).subject).toBe("password.reset 1");
  });
});
