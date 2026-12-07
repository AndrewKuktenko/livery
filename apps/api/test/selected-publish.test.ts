import type { AuditEvent, Drafts, PublishFailure, Version } from "@livery/contract";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const booking = "booking.confirmed";
const reset = "password.reset";
const slot = (template: string, name: string) => `/v1/templates/${template}/slots/${name}/en-US`;

async function expectStatus(response: Promise<Response>, status: number): Promise<unknown> {
  const answer = await response;
  const body: unknown = await answer.json();
  expect({ status: answer.status, body }).toMatchObject({ status });
  return body;
}

const only = (selection: { templates?: string[]; theme?: boolean; layout?: boolean }) => ({
  only: selection,
});

describe("a Selected publish: the chosen parts of the drafts, one Workspace-wide Version", () => {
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

  /** Version 1: two Templates and a Workspace footer. */
  async function published(): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Acme");
    for (const template of [booking, reset]) {
      await expectStatus(
        workspace.put(`/v1/templates/${template}`, { schema: {}, sample: { firstName: "Ada" } }),
        200,
      );
      await expectStatus(workspace.put(slot(template, "subject"), { value: "Old subject" }), 200);
      await expectStatus(workspace.put(slot(template, "preheader"), { value: "Hi" }), 200);
      await expectStatus(workspace.put(slot(template, "body"), { value: "<p>Old body</p>" }), 200);
    }
    await expectStatus(workspace.put("/v1/theme/footer", { value: "Old footer" }), 200);
    await expectStatus(workspace.owner.post("/v1/publish"), 201);
    return workspace;
  }

  test("one Template's drafts go live while another's stay drafts", async () => {
    const workspace = await published();
    await expectStatus(workspace.put(slot(booking, "subject"), { value: "New booking" }), 200);
    await expectStatus(workspace.put(slot(reset, "subject"), { value: "New reset" }), 200);

    expect(
      await expectStatus(workspace.owner.post("/v1/publish", only({ templates: [booking] })), 201),
    ).toEqual({ version: 2, checks: [] });

    expect((await render(workspace, booking)).subject).toBe("New booking");
    expect((await render(workspace, reset)).subject).toBe("Old subject");
    const drafts = (await expectStatus(workspace.get("/v1/drafts"), 200)) as Drafts;
    expect(drafts.publishedVersion).toBe(2);
    expect(drafts.changes).toMatchObject({
      added: [],
      changed: [`templates/${reset}/slots/subject/en-US`],
      removed: [],
    });
    const version = (await expectStatus(workspace.get("/v1/versions/2"), 200)) as Version;
    expect(version.diff.changed).toEqual([`templates/${booking}/slots/subject/en-US`]);
  });

  test("the Theme left out stays a draft, and the Template renders with the live Theme", async () => {
    const workspace = await published();
    await expectStatus(workspace.put("/v1/theme/footer", { value: "New footer" }), 200);
    await expectStatus(
      workspace.put(slot(booking, "body"), { value: "<p>Footer: {{ theme.footer }}</p>" }),
      200,
    );

    await expectStatus(workspace.owner.post("/v1/publish", only({ templates: [booking] })), 201);

    const email = await render(workspace, booking);
    expect(email.html).toContain("Footer: Old footer");
    expect(email.html).not.toContain("New footer");
    const drafts = (await expectStatus(workspace.get("/v1/drafts"), 200)) as Drafts;
    expect(drafts.changes.changed).toEqual(["theme/footer"]);

    // Then the Theme alone.
    await expectStatus(workspace.owner.post("/v1/publish", only({ theme: true })), 201);
    expect((await render(workspace, booking)).html).toContain("Footer: New footer");
  });

  test("the checks run on what would go live: a broken draft left out doesn't block, one chosen does", async () => {
    const workspace = await published();
    await expectStatus(workspace.put(slot(booking, "subject"), { value: "New booking" }), 200);
    // `guestCount` isn't in the sample: the render check fails on it.
    await expectStatus(
      workspace.put(slot(reset, "body"), { value: "<p>{{ guestCount }} guests</p>" }),
      200,
    );

    const all = (await expectStatus(workspace.owner.post("/v1/publish"), 422)) as PublishFailure;
    expect(all.error.checks.map((check) => check.template)).toContain(reset);
    const chosen = (await expectStatus(
      workspace.owner.post("/v1/publish", only({ templates: [reset] })),
      422,
    )) as PublishFailure;
    expect(chosen.error.code).toBe("checks_failed");
    expect(chosen.error.checks.filter((check) => check.level === "error")).toEqual([
      expect.objectContaining({ template: reset, message: expect.stringContaining("guestCount") }),
    ]);

    await expectStatus(workspace.owner.post("/v1/publish", only({ templates: [booking] })), 201);
    expect((await render(workspace, booking)).subject).toBe("New booking");
  });

  test("the audit log records the publish with what it chose", async () => {
    const workspace = await published();
    await expectStatus(workspace.put(slot(booking, "subject"), { value: "New booking" }), 200);

    await expectStatus(workspace.owner.post("/v1/publish", only({ templates: [booking] })), 201);

    const response = await workspace.owner.get("/v1/audit");
    const { events } = (await response.json()) as { events: AuditEvent[] };
    const entry = events.find((event) => event.path === "/v1/publish");
    expect(entry?.body).toEqual({
      only: { templates: [booking], theme: false, layout: false, details: false },
    });
  });

  // Before the first Version a Selected publish builds on the drafts: email-publish.test.ts.
  test("a chosen part with no drafts is no_changes", async () => {
    const workspace = await published();
    await expectStatus(workspace.put(slot(booking, "subject"), { value: "New booking" }), 200);
    expect(
      await expectStatus(workspace.owner.post("/v1/publish", only({ theme: true })), 409),
    ).toMatchObject({ error: { code: "no_changes" } });
  });

  test("an Editor can't publish part of the drafts either", async () => {
    const workspace = await published();
    await expectStatus(workspace.put(slot(booking, "subject"), { value: "New booking" }), 200);
    const editor = await workspace.addMember("editor");
    const refused = await editor.post("/v1/publish", only({ templates: [booking] }));
    expect(refused.status).toBe(403);
  });
});
