/**
 * Saved sections (docs/adr/0066): a named set of Elements with their text, put into emails as
 * a copy or synced. A synced section changes every email holding it at the next publish; a copy
 * is the email's own and never changes with the section.
 */
import type { Drafts, SavedSection } from "@livery/contract";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const schema = { type: "object", properties: {} };
const designPath = (template: string) => `/v1/templates/${template}/body-design`;
const slotPath = (template: string, slot: string) =>
  `/v1/templates/${template}/slots/${slot}/en-US`;

/** A footer: a divider and a line of text. */
function footer(words: string) {
  return {
    design: {
      version: 1,
      elements: [
        { id: "el_footline", type: "divider" },
        { id: "el_footer", type: "text" },
      ],
    },
    texts: { "el_footer.text": { "en-US": `<p>${words}</p>` } },
  };
}

async function ok(response: Promise<Response>): Promise<Response> {
  const settled = await response;
  if (settled.status >= 300) throw new Error(`${settled.status}: ${await settled.text()}`);
  return settled;
}

async function json<T>(response: Promise<Response>): Promise<T> {
  return (await (await ok(response)).json()) as T;
}

/** An email `template` whose design is a hello text, then `then`, with its subject. */
async function email(
  workspace: WorkspaceSession,
  template: string,
  then: unknown[],
  slots: Record<string, string> = {},
): Promise<void> {
  await ok(workspace.put(`/v1/templates/${template}`, { schema, sample: {} }));
  await ok(workspace.put(slotPath(template, "subject"), { value: `About ${template}` }));
  await ok(
    workspace.put(designPath(template), {
      design: { version: 1, elements: [{ id: "el_hello", type: "text" }, ...then] },
    }),
  );
  await ok(
    workspace.put(slotPath(template, "el_hello.text"), { value: `<p>Hi from ${template}</p>` }),
  );
  for (const [slot, value] of Object.entries(slots)) {
    await ok(workspace.put(slotPath(template, slot), { value }));
  }
}

async function saved(workspace: WorkspaceSession, words: string): Promise<SavedSection> {
  return json<SavedSection>(
    workspace.post("/v1/sections", { name: "My footer", content: footer(words) }),
  );
}

describe("Saved sections, synced and copied", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function render(workspace: WorkspaceSession, template: string): Promise<string> {
    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      return (await livery.render({ template, data: {} })).html;
    } finally {
      livery.close();
    }
  }

  test("a synced section edited once changes every email holding it at the next publish; a copy doesn't", async () => {
    const workspace = await api.createWorkspace("Harbour");
    const section = await saved(workspace, "Harbour Lodge · 1 Quay St");
    const synced = { id: "el_footsync", type: "synced", sectionId: section.id };
    await email(workspace, "welcome", [synced]);
    await email(workspace, "booking", [synced]);
    // The receipt took a copy: its own Elements, with the text as its own Element Slots.
    await email(
      workspace,
      "receipt",
      [
        { id: "el_mydivider", type: "divider" },
        { id: "el_myfooter", type: "text" },
      ],
      { "el_myfooter.text": "<p>Harbour Lodge · 1 Quay St</p>" },
    );
    await ok(workspace.owner.post("/v1/publish"));
    for (const template of ["welcome", "booking", "receipt"]) {
      expect(await render(workspace, template)).toContain("Harbour Lodge · 1 Quay St");
    }

    const listed = await json<{ sections: SavedSection[] }>(workspace.get("/v1/sections"));
    expect(listed.sections).toMatchObject([
      {
        id: section.id,
        name: "My footer",
        usedIn: [
          { template: "booking", name: null },
          { template: "welcome", name: null },
        ],
        unpublishedChanges: false,
      },
    ]);

    const changed = await json<SavedSection>(
      workspace.put(`/v1/sections/${section.id}`, { content: footer("Harbour Lodge · 9 Pier Rd") }),
    );
    expect(changed.unpublishedChanges).toBe(true);
    // Its publish: the emails holding it, with it.
    await ok(
      workspace.owner.post("/v1/publish", {
        only: { templates: ["booking", "welcome"], sections: [section.id] },
      }),
    );

    for (const template of ["welcome", "booking"]) {
      const html = await render(workspace, template);
      expect(html).toContain("Harbour Lodge · 9 Pier Rd");
      expect(html).toContain(`Hi from ${template}`);
    }
    const receipt = await render(workspace, "receipt");
    expect(receipt).toContain("Harbour Lodge · 1 Quay St");
    expect(receipt).not.toContain("9 Pier Rd");
  });

  test("an email's first publish takes a section that isn't live yet with it", async () => {
    const workspace = await api.createWorkspace("Seaside");
    const section = await saved(workspace, "Seaside Inn");
    await email(workspace, "welcome", [
      { id: "el_footsync", type: "synced", sectionId: section.id },
    ]);

    await ok(workspace.owner.post("/v1/publish", { only: { templates: ["welcome"] } }));

    expect(await render(workspace, "welcome")).toContain("Seaside Inn");
    const drafts = await json<Drafts>(workspace.get("/v1/drafts"));
    expect(drafts.changes.added).not.toContain(`sections/${section.id}`);
  });

  test("another email's publish keeps the live section, not its newer draft", async () => {
    const workspace = await api.createWorkspace("Metro");
    const section = await saved(workspace, "Metro Suites");
    const synced = { id: "el_footsync", type: "synced", sectionId: section.id };
    await email(workspace, "welcome", [synced]);
    await email(workspace, "booking", [synced]);
    await ok(workspace.owner.post("/v1/publish"));
    await ok(
      workspace.put(`/v1/sections/${section.id}`, { content: footer("Metro Suites Downtown") }),
    );
    await ok(workspace.put(slotPath("welcome", "subject"), { value: "Welcome!" }));

    await ok(workspace.owner.post("/v1/publish", { only: { templates: ["welcome"] } }));

    expect(await render(workspace, "welcome")).not.toContain("Downtown");
    const drafts = await json<Drafts>(workspace.get("/v1/drafts"));
    expect(drafts.changes.changed).toEqual([`sections/${section.id}`]);
  });

  test("deleting a section leaves each email holding it a copy, so no email changes", async () => {
    const workspace = await api.createWorkspace("Quay");
    const section = await saved(workspace, "Quay House");
    await email(workspace, "welcome", [
      { id: "el_footsync", type: "synced", sectionId: section.id },
    ]);
    await ok(workspace.owner.post("/v1/publish"));

    expect((await workspace.delete(`/v1/sections/${section.id}`)).status).toBe(204);

    const design = await json<{ design: { elements: { id: string; type: string }[] } }>(
      workspace.get(designPath("welcome")),
    );
    expect(design.design.elements.map((element) => element.type)).toEqual([
      "text",
      "divider",
      "text",
    ]);
    expect(design.design.elements.some((element) => element.id === "el_footer")).toBe(false);
    await ok(workspace.owner.post("/v1/publish"));
    expect(await render(workspace, "welcome")).toContain("Quay House");
    expect((await workspace.get(`/v1/sections/${section.id}`)).status).toBe(404);
  });

  test("a synced section sits at a design's top level, once, and a section holds no synced one", async () => {
    const workspace = await api.createWorkspace("Rules");
    const section = await saved(workspace, "Rules");
    await ok(workspace.put("/v1/templates/welcome", { schema, sample: {} }));
    const synced = (id: string) => ({ id, type: "synced", sectionId: section.id });

    const twice = await workspace.put(designPath("welcome"), {
      design: { version: 1, elements: [synced("el_a"), synced("el_b")] },
    });
    expect(twice.status).toBe(400);
    const nested = await workspace.put(designPath("welcome"), {
      design: {
        version: 1,
        elements: [{ id: "el_box", type: "section", children: [synced("el_a")] }],
      },
    });
    expect(nested.status).toBe(400);
    const inside = await workspace.post("/v1/sections", {
      name: "Wrapper",
      content: { design: { version: 1, elements: [synced("el_a")] }, texts: {} },
    });
    expect(inside.status).toBe(400);
  });

  test("Save as template keeps a copy of a synced section, not a reference to it", async () => {
    const workspace = await api.createWorkspace("Starters");
    const section = await saved(workspace, "Starters Lodge");
    await email(workspace, "welcome", [
      { id: "el_footsync", type: "synced", sectionId: section.id },
    ]);
    const starter = await json<{ id: string }>(
      workspace.post("/v1/starters", { name: "Our welcome", template: "welcome" }),
    );
    // The section changes after: the Starter keeps what it was saved with.
    await ok(workspace.put(`/v1/sections/${section.id}`, { content: footer("Changed later") }));

    const preview = await json<{ html: string }>(
      workspace.get(`/v1/starters/${starter.id}/preview`),
    );
    expect(preview.html).toContain("Starters Lodge");
    expect(preview.html).not.toContain("Changed later");
  });

  test("Viewers read sections; they can't save one", async () => {
    const workspace = await api.createWorkspace("Viewers");
    await saved(workspace, "Viewers");
    const viewer = await workspace.addMember("viewer");
    expect((await viewer.get("/v1/sections")).status).toBe(200);
    const refused = await viewer.post("/v1/sections", { name: "Mine", content: footer("x") });
    expect(refused.status).toBe(403);
  });
});
