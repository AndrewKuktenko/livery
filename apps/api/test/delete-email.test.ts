import type { Drafts } from "@livery/contract";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const welcome = "welcome";
const reset = "password.reset";
const slot = (template: string, name: string) => `/v1/templates/${template}/slots/${name}/en-US`;

async function expectStatus(response: Promise<Response>, status: number): Promise<unknown> {
  const answer = await response;
  const text = await answer.text();
  expect({ status: answer.status, body: text }).toMatchObject({ status });
  return text ? (JSON.parse(text) as unknown) : undefined;
}

/**
 * Deleting an email in the editor: its Template and every draft of it go at once; a live one
 * stays in the published bundle until the next publish, which leaves it out.
 */
describe("deleting an email", () => {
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
      return await livery.render({ template, data: {} });
    } finally {
      livery.close();
    }
  }

  /** A Workspace with two emails made in the editor, drafted and not published. */
  async function drafted(): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Acme");
    for (const template of [welcome, reset]) {
      await expectStatus(
        workspace.owner.put(`/v1/templates/${template}`, {
          schema: { type: "object", properties: {} },
          sample: {},
          source: "editor",
        }),
        200,
      );
      await expectStatus(workspace.owner.put(slot(template, "subject"), { value: template }), 200);
      await expectStatus(workspace.owner.put(slot(template, "body"), { value: "<p>Hi</p>" }), 200);
    }
    return workspace;
  }

  test("one nobody published goes with its drafts, and an Editor may delete it", async () => {
    const workspace = await drafted();
    const editor = await workspace.addMember("editor");

    expect(await expectStatus(editor.delete(`/v1/templates/${welcome}`), 200)).toEqual({
      template: welcome,
      live: false,
    });

    await expectStatus(workspace.owner.get(`/v1/templates/${welcome}`), 404);
    const drafts = (await expectStatus(workspace.owner.get("/v1/drafts"), 200)) as Drafts;
    expect(
      Object.keys(drafts.values).filter((path) => path.startsWith(`templates/${welcome}`)),
    ).toEqual([]);
    // Its name is free again, and a new email under it starts with nothing.
    await expectStatus(
      workspace.owner.put(`/v1/templates/${welcome}`, {
        schema: { type: "object", properties: {} },
        sample: {},
        source: "editor",
      }),
      200,
    );
    const slots = (await expectStatus(
      workspace.owner.get(`/v1/templates/${welcome}/slots`),
      200,
    )) as { slots: Record<string, unknown> };
    expect(JSON.stringify(slots)).not.toContain("<p>Hi</p>");
    await expectStatus(workspace.owner.delete(`/v1/templates/${welcome}`), 200);
    await expectStatus(workspace.owner.delete(`/v1/templates/${welcome}`), 404);
  });

  test("a live one sends until the next publish, which leaves it out, whatever it publishes", async () => {
    const workspace = await drafted();
    await expectStatus(workspace.owner.post("/v1/publish"), 201);
    expect((await render(workspace, welcome)).subject).toBe(welcome);

    expect(await expectStatus(workspace.owner.delete(`/v1/templates/${welcome}`), 200)).toEqual({
      template: welcome,
      live: true,
    });
    // Still in the published bundle: deleting is a draft.
    expect((await render(workspace, welcome)).subject).toBe(welcome);
    const drafts = (await expectStatus(workspace.owner.get("/v1/drafts"), 200)) as Drafts;
    expect(drafts.changes.removed).toContain(`templates/${welcome}`);

    // Publishing the other email alone leaves it out too.
    await expectStatus(workspace.owner.put(slot(reset, "subject"), { value: "Reset 2" }), 200);
    await expectStatus(workspace.owner.post("/v1/publish", { only: { templates: [reset] } }), 201);
    await expect(render(workspace, welcome)).rejects.toThrow(/welcome/);
    expect((await render(workspace, reset)).subject).toBe("Reset 2");
  });

  test("only a Manager deletes a live one", async () => {
    const workspace = await drafted();
    await expectStatus(workspace.owner.post("/v1/publish"), 201);
    const editor = await workspace.addMember("editor");

    const refused = (await expectStatus(editor.delete(`/v1/templates/${welcome}`), 403)) as {
      error: { code: string };
    };
    expect(refused.error.code).toBe("forbidden");
    await expectStatus(editor.get(`/v1/templates/${welcome}`), 200);
  });

  test("one your developers push can't be deleted: it's in their code", async () => {
    const workspace = await api.createWorkspace("Acme");
    await expectStatus(workspace.put(`/v1/templates/${welcome}`, { schema: {}, sample: {} }), 200);

    const refused = (await expectStatus(
      workspace.owner.delete(`/v1/templates/${welcome}`),
      409,
    )) as { error: { code: string } };
    expect(refused.error.code).toBe("defined_in_code");
    await expectStatus(workspace.delete(`/v1/templates/${welcome}`), 409);
    await expectStatus(workspace.owner.get(`/v1/templates/${welcome}`), 200);
  });
});
