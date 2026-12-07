/**
 * Emails created in the editor (spec #50): "New email" writes a Template through
 * `PUT /v1/templates/{key}` with an empty schema and sample and a Starter's design, its personal
 * details are edited in the editor (the schema and sample), a Template pushed from code keeps
 * its details out of the editor's reach, and "Save as template" keeps an email's design as a
 * Workspace Starter for the gallery.
 */
import { runCli } from "@liverymail/cli";
import { createLivery } from "liverymail";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));

/** What "New email" sends: no details yet, written by the editor. */
const EMPTY = { schema: { type: "object", properties: {} }, sample: {} };

async function ok(response: Promise<Response>): Promise<Response> {
  const settled = await response;
  if (settled.status >= 300) throw new Error(`${settled.status}: ${await settled.text()}`);
  return settled;
}

async function json<T = Record<string, unknown>>(response: Promise<Response>): Promise<T> {
  return (await (await ok(response)).json()) as T;
}

describe("emails created in the editor", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function render(workspace: WorkspaceSession, template: string, data = {}) {
    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      return await livery.render({ template, data });
    } finally {
      livery.close();
    }
  }

  async function push(workspace: WorkspaceSession) {
    const quiet = { write: () => true };
    const code = await runCli(["push", "--file", templatesFile], {
      env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
      fetch: api.fetch,
      stdout: quiet,
      stderr: quiet,
    });
    expect(code).toBe(0);
  }

  test("an email made from a Starter publishes and renders, with its name and source", async () => {
    const workspace = await api.createWorkspace("Harbour");
    const person = workspace.owner;
    const created = await json(
      person.put("/v1/templates/welcome", {
        ...EMPTY,
        name: "Welcome",
        source: "editor",
        starter: "welcome",
      }),
    );
    expect(created).toMatchObject({ key: "welcome", name: "Welcome", source: "editor" });

    const design = await json<{ design: { elements: { type: string }[] } | null }>(
      person.get("/v1/templates/welcome/body-design"),
    );
    const types = design.design?.elements.map((element) => element.type) ?? [];
    expect(types[0]).toBe("logo");
    expect(types).toContain("button");

    await ok(person.put("/v1/theme/primaryColor", { value: "#0a7d5c" }));
    await ok(person.post("/v1/publish"));
    const email = await render(workspace, "welcome");
    expect(email.subject).not.toBe("");
    // The button takes the Brand's colour.
    expect(email.html.toLowerCase()).toContain("#0a7d5c");
  });

  test("a new email starts with a First name detail and its example, whichever built-in Starter it's made from", async () => {
    const workspace = await api.createWorkspace("First names");
    const person = workspace.owner;
    const firstName = { type: "string", title: "First name" };
    for (const starter of ["blank", "welcome", "receipt"]) {
      const made = await json<{
        schema: { properties: Record<string, unknown> };
        sample: Record<string, unknown>;
      }>(person.put(`/v1/templates/new_${starter}`, { ...EMPTY, source: "editor", starter }));
      expect({ starter, properties: made.schema.properties, sample: made.sample }).toEqual({
        starter,
        properties: { firstName },
        sample: { firstName: "Ada" },
      });
    }
    // It's there to put in a text from the first one written, and the preview fills it in.
    await ok(
      person.put("/v1/templates/new_blank/slots/subject/en-US", { value: "Hi {{ firstName }}" }),
    );
    const preview = await json<{ subject: string }>(
      person.post("/v1/preview", { template: "new_blank" }),
    );
    expect(preview.subject).toBe("Hi Ada");
    // Details the request brings are added to it.
    const more = await json<{ schema: { properties: Record<string, unknown> } }>(
      person.put("/v1/templates/with_code", {
        schema: { type: "object", properties: { code: { type: "string", title: "Code" } } },
        sample: { code: "SPRING" },
        source: "editor",
        starter: "blank",
      }),
    );
    expect(Object.keys(more.schema.properties).toSorted()).toEqual(["code", "firstName"]);
  });

  test("a detail added in the editor updates the schema and sample, and the email reads it", async () => {
    const workspace = await api.createWorkspace("Details");
    const person = workspace.owner;
    await ok(
      person.put("/v1/templates/hello", {
        ...EMPTY,
        name: "Hello",
        source: "editor",
        starter: "blank",
      }),
    );
    const schema = {
      type: "object",
      properties: { firstName: { type: "string", title: "First name" } },
    };
    const updated = await json(
      person.put("/v1/templates/hello", { schema, sample: { firstName: "Ada" }, source: "editor" }),
    );
    expect(updated).toMatchObject({ schema, sample: { firstName: "Ada" }, source: "editor" });
    // Renaming the email is its own write; the definition keeps the name it was created with.
    expect(updated.name).toBe("Hello");

    await ok(
      person.put("/v1/templates/hello/slots/subject/en-US", { value: "Hi {{ firstName }}" }),
    );
    const preview = await json<{ subject: string }>(
      person.post("/v1/preview", { template: "hello" }),
    );
    expect(preview.subject).toBe("Hi Ada");
  });

  test("a Template pushed from code keeps its details: the editor's write is refused", async () => {
    const workspace = await api.createWorkspace("Pushed");
    await push(workspace);
    const before = await json(workspace.get("/v1/templates/booking.confirmed"));
    expect(before.source).toBe("code");

    const refused = await workspace.owner.put("/v1/templates/booking.confirmed", {
      ...EMPTY,
      source: "editor",
    });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: "defined_in_code" } });
    const after = await json(workspace.get("/v1/templates/booking.confirmed"));
    expect(after.schema).toEqual(before.schema);
  });

  test("a push takes over an email made in the editor", async () => {
    const workspace = await api.createWorkspace("Taken over");
    await ok(
      workspace.owner.put("/v1/templates/booking.confirmed", {
        ...EMPTY,
        name: "Your booking",
        source: "editor",
      }),
    );
    await push(workspace);
    const pushed = await json(workspace.get("/v1/templates/booking.confirmed"));
    expect(pushed).toMatchObject({ source: "code", name: "Your booking" });
  });

  test("an email is renamed apart from its key, a pushed one too", async () => {
    const workspace = await api.createWorkspace("Rename");
    await push(workspace);
    const renamed = await json(
      workspace.owner.put("/v1/templates/booking.confirmed/name", { name: "Booking confirmed!" }),
    );
    expect(renamed).toMatchObject({ key: "booking.confirmed", name: "Booking confirmed!" });
    await push(workspace);
    const listed = await json<{ templates: { key: string; name: string | null }[] }>(
      workspace.get("/v1/templates"),
    );
    expect(listed.templates.find((t) => t.key === "booking.confirmed")?.name).toBe(
      "Booking confirmed!",
    );
    const blank = await workspace.owner.put("/v1/templates/booking.confirmed/name", { name: " " });
    expect(blank.status).toBe(400);
  });

  test("a Starter only starts a new email: an existing key or an unknown Starter is refused", async () => {
    const workspace = await api.createWorkspace("Refusals");
    const person = workspace.owner;
    await ok(
      person.put("/v1/templates/welcome", { ...EMPTY, source: "editor", starter: "welcome" }),
    );
    const again = await person.put("/v1/templates/welcome", {
      ...EMPTY,
      source: "editor",
      starter: "receipt",
    });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: { code: "template_exists" } });

    const unknown = await person.put("/v1/templates/other", {
      ...EMPTY,
      source: "editor",
      starter: "no_such_starter",
    });
    expect(unknown.status).toBe(404);
    expect(await json(person.get("/v1/templates"))).toMatchObject({
      templates: [{ key: "welcome" }],
    });
  });

  test("the gallery: built-in Starters, each previewed in the Workspace's Theme", async () => {
    const workspace = await api.createWorkspace("Gallery");
    await ok(workspace.owner.put("/v1/theme/primaryColor", { value: "#c2410c" }));
    const { starters } = await json<{ starters: { id: string; name: string; saved: boolean }[] }>(
      workspace.owner.get("/v1/starters"),
    );
    expect(starters.map((s) => s.id)).toEqual([
      "blank",
      "welcome",
      "receipt",
      "newsletter",
      "password_reset",
      "booking_confirmation",
    ]);
    expect(starters.every((s) => !s.saved)).toBe(true);
    for (const { id } of starters.filter((s) => s.id !== "blank")) {
      const preview = await json<{ html: string }>(
        workspace.owner.get(`/v1/starters/${id}/preview`),
      );
      expect({ id, themed: preview.html.toLowerCase().includes("#c2410c") }).toEqual({
        id,
        themed: true,
      });
    }
    const missing = await workspace.owner.get("/v1/starters/nope/preview");
    expect(missing.status).toBe(404);
  });

  test("a Starter's preview says what an inbox shows of it, for the Theme preview's Inbox", async () => {
    const workspace = await api.createWorkspace("Acme");
    const preview = await json<{
      subject: string;
      inbox: { phoneSubject: string; previewText: string; warnings: unknown[] };
    }>(workspace.owner.get("/v1/starters/welcome/preview"));
    expect(preview.subject).toBe("Welcome aboard!");
    expect(preview.inbox).toMatchObject({ phoneSubject: "Welcome aboard!", warnings: [] });
    expect(preview.inbox.previewText).not.toBe("");
  });

  test("Save as template: the email's design, text and details start the next one", async () => {
    const workspace = await api.createWorkspace("Saved");
    const person = workspace.owner;
    await ok(person.put("/v1/templates/promo", { ...EMPTY, source: "editor", starter: "blank" }));
    const schema = { type: "object", properties: { code: { type: "string", title: "Code" } } };
    await ok(
      person.put("/v1/templates/promo", { schema, sample: { code: "SPRING" }, source: "editor" }),
    );
    await ok(person.put("/v1/templates/promo/slots/subject/en-US", { value: "Use {{ code }}" }));

    const saved = await json<{ id: string; name: string; saved: boolean }>(
      person.post("/v1/starters", { name: "Spring promo", template: "promo" }),
    );
    expect(saved).toMatchObject({ name: "Spring promo", saved: true });
    const { starters } = await json<{ starters: { id: string }[] }>(person.get("/v1/starters"));
    expect(starters.map((s) => s.id)).toContain(saved.id);

    await ok(
      person.put("/v1/templates/promo_2", { ...EMPTY, source: "editor", starter: saved.id }),
    );
    const copy = await json(person.get("/v1/templates/promo_2"));
    expect(copy).toMatchObject({ schema, sample: { code: "SPRING" }, source: "editor" });
    const preview = await json<{ subject: string }>(
      person.post("/v1/preview", { template: "promo_2" }),
    );
    expect(preview.subject).toBe("Use SPRING");

    // A Viewer sees the gallery but saves nothing to it.
    const viewer = await workspace.addMember("viewer");
    expect((await viewer.get("/v1/starters")).status).toBe(200);
    const refused = await viewer.post("/v1/starters", { name: "Mine", template: "promo" });
    expect(refused.status).toBe(403);

    await ok(person.delete(`/v1/starters/${saved.id}`));
    const after = await json<{ starters: { id: string }[] }>(person.get("/v1/starters"));
    expect(after.starters.map((s) => s.id)).not.toContain(saved.id);
    // Built-in Starters can't be removed.
    expect((await person.delete("/v1/starters/welcome")).status).toBe(404);
  });

  test("one Workspace's saved Starters aren't another's", async () => {
    const first = await api.createWorkspace("First");
    const second = await api.createWorkspace("Second");
    await ok(
      first.owner.put("/v1/templates/promo", { ...EMPTY, source: "editor", starter: "blank" }),
    );
    const saved = await json<{ id: string }>(
      first.owner.post("/v1/starters", { name: "Ours", template: "promo" }),
    );
    const { starters } = await json<{ starters: { id: string }[] }>(
      second.owner.get("/v1/starters"),
    );
    expect(starters.map((s) => s.id)).not.toContain(saved.id);
    expect((await second.owner.get(`/v1/starters/${saved.id}/preview`)).status).toBe(404);
    const refused = await second.owner.put("/v1/templates/stolen", {
      ...EMPTY,
      source: "editor",
      starter: saved.id,
    });
    expect(refused.status).toBe(404);
  });
});
