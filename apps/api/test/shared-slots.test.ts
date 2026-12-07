import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";
import { CLASSIC_LAYOUT, classic } from "./fixtures/classic-layout.ts";

/** The classic Layout with a localized footer line under the Theme's: `{{ slot.footer }}`. */
const LAYOUT_WITH_FOOTER = CLASSIC_LAYOUT.replace(
  "{{ theme.footer }}</mj-text>",
  "{{ theme.footer }}</mj-text>\n        <mj-text>{{ slot.footer }}</mj-text>",
);

const TEMPLATES = ["booking.confirmed", "booking.cancelled"] as const;

async function ok(response: Promise<Response>): Promise<void> {
  const result = await response;
  if (result.status >= 300) throw new Error(`${String(result.status)}: ${await result.text()}`);
}

const slotPath = (template: string, slot: string, locale = "en-US") =>
  `/v1/templates/${template}/slots/${slot}/${locale}`;
const sharedPath = (slot: string, locale = "en-US") => `/v1/layout/slots/${slot}/${locale}`;

async function render(
  api: TestApi,
  workspace: WorkspaceSession,
  template: string,
  options: { locale?: string } = {},
) {
  const livery = createLivery({
    apiKey: await workspace.sdkKey(),
    baseUrl: BASE_URL,
    fetch: api.fetch,
    publicKeys: api.publicKeys,
    cacheDir: false,
  });
  try {
    return await livery.render({ template, ...options, data: { firstName: "Ada" } });
  } finally {
    livery.close();
  }
}

describe("Shared Slots: the Layout's own Slots, read by every Template", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /** Two Templates with a subject and body each, under a Layout that reads `slot.footer`. */
  async function workspaceWithFooter(): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Stayline", classic);
    await ok(workspace.put("/v1/layout", { mjml: LAYOUT_WITH_FOOTER }));
    for (const template of TEMPLATES) {
      await ok(
        workspace.put(`/v1/templates/${template}`, {
          schema: { type: "object", properties: { firstName: { type: "string" } } },
          sample: { firstName: "Ada" },
        }),
      );
      await ok(workspace.put(slotPath(template, "subject"), { value: template }));
      await ok(workspace.put(slotPath(template, "preheader"), { value: "See you soon" }));
      await ok(workspace.put(slotPath(template, "body"), { value: "<p>Hi {{ firstName }}</p>" }));
    }
    return workspace;
  }

  test("a shared Slot written once reaches every Template's email", async () => {
    const workspace = await workspaceWithFooter();
    await ok(workspace.put(sharedPath("footer"), { value: "Partnered with Stayline" }));
    await ok(workspace.owner.post("/v1/publish"));

    for (const template of TEMPLATES) {
      expect((await render(api, workspace, template)).html).toContain("Partnered with Stayline");
    }
  });

  test("the preview shows the Shared Slot draft", async () => {
    const workspace = await workspaceWithFooter();
    await ok(workspace.put(sharedPath("footer"), { value: "Partnered with Stayline" }));

    const preview = await workspace.post("/v1/preview", { template: TEMPLATES[1] });
    expect(preview.status).toBe(200);
    const { html, checks } = (await preview.json()) as { html: string; checks: unknown[] };
    expect(html).toContain("Partnered with Stayline");
    expect(checks).toEqual([]);
  });

  test("changing only a Shared Slot is a change to publish, and the Version's diff names it", async () => {
    const workspace = await workspaceWithFooter();
    await ok(workspace.put(sharedPath("footer"), { value: "Partnered with Stayline" }));
    await ok(workspace.owner.post("/v1/publish"));
    await ok(workspace.put(sharedPath("footer"), { value: "A Stayline partner" }));

    const published = await workspace.owner.post("/v1/publish");
    expect(published.status).toBe(201);
    const { version } = (await published.json()) as { version: number };
    expect((await render(api, workspace, TEMPLATES[0])).html).toContain("A Stayline partner");
    const diff = (await (await workspace.get(`/v1/versions/${String(version)}`)).json()) as {
      diff: { changed: string[] };
    };
    expect(diff.diff.changed).toEqual(["layout/slots/footer/en-US"]);
  });

  test("a Template's own Slot of the same name wins over the Shared Slot, for that Template only", async () => {
    const workspace = await workspaceWithFooter();
    await ok(workspace.put(sharedPath("footer"), { value: "Partnered with Stayline" }));
    await ok(workspace.put(slotPath(TEMPLATES[1], "footer"), { value: "Sorry to see you go" }));
    await ok(workspace.owner.post("/v1/publish"));

    expect((await render(api, workspace, TEMPLATES[0])).html).toContain("Partnered with Stayline");
    const own = (await render(api, workspace, TEMPLATES[1])).html;
    expect(own).toContain("Sorry to see you go");
    expect(own).not.toContain("Partnered with Stayline");
  });

  test("a Shared Slot resolves along the locale chain, like a Template's Slot", async () => {
    const workspace = await workspaceWithFooter();
    await ok(workspace.put(sharedPath("footer"), { value: "Partnered with Stayline" }));
    await ok(workspace.put(sharedPath("footer", "fr"), { value: "Partenaire de Stayline" }));
    await ok(workspace.owner.post("/v1/publish"));

    const template = TEMPLATES[0];
    expect((await render(api, workspace, template)).html).toContain("Partnered with Stayline");
    const french = await render(api, workspace, template, { locale: "fr-CA" });
    expect(french.html).toContain("Partenaire de Stayline");

    const read = await workspace.get("/v1/layout/slots");
    expect(await read.json()).toMatchObject({
      locales: {
        "en-US": {
          footer: { value: "Partnered with Stayline", source: "workspace", locale: "en-US" },
        },
        fr: { footer: { value: "Partenaire de Stayline", source: "workspace", locale: "fr" } },
      },
    });
  });

  test("the drafts review names who wrote a Shared Slot, and a rollback that resets the drafts puts it back", async () => {
    const workspace = await workspaceWithFooter();
    await ok(workspace.put(sharedPath("footer"), { value: "Partnered with Stayline" }));
    await ok(workspace.owner.post("/v1/publish"));
    await ok(workspace.owner.put(sharedPath("footer"), { value: "Changed" }));
    await ok(workspace.put(sharedPath("footer", "fr"), { value: "Partenaire" }));

    const drafts = (await (await workspace.get("/v1/drafts")).json()) as {
      changes: { added: string[]; changed: string[] };
      writers: Record<string, { keyId: string | null }>;
    };
    expect(drafts.changes.changed).toEqual(["layout/slots/footer/en-US"]);
    expect(drafts.changes.added).toEqual(["layout/slots/footer/fr"]);
    expect(drafts.writers["layout/slots/footer/en-US"]).toMatchObject({ keyId: null });
    expect(drafts.writers["layout/slots/footer/fr"]?.keyId).toEqual(expect.any(String));

    await ok(workspace.owner.post("/v1/publish"));
    await ok(workspace.owner.post("/v1/versions/1/rollback", { resetDrafts: true }));
    const read = (await (await workspace.get("/v1/layout/slots")).json()) as {
      locales: Record<string, Record<string, { value: string }>>;
    };
    expect(read.locales["en-US"]?.footer?.value).toBe("Partnered with Stayline");
    expect(read.locales.fr).toBeUndefined();
  });
});

/** A publish's refusal (422), with its checks. */
async function refusal(workspace: WorkspaceSession): Promise<Refusal["error"]> {
  const response = await workspace.owner.post("/v1/publish");
  expect(response.status).toBe(422);
  return ((await response.json()) as Refusal).error;
}

interface Refusal {
  error: { code: string; message: string; checks: Check[] };
}
interface Check {
  check: string;
  level: "error" | "warning";
  template?: string;
  message: string;
}

describe("publish checks cover Shared Slots", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function workspaceWithFooter(): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Stayline", classic);
    await ok(workspace.put("/v1/layout", { mjml: LAYOUT_WITH_FOOTER }));
    for (const template of TEMPLATES) {
      await ok(
        workspace.put(`/v1/templates/${template}`, {
          schema: { type: "object", properties: { firstName: { type: "string" } } },
          sample: { firstName: "Ada" },
        }),
      );
      await ok(workspace.put(slotPath(template, "subject"), { value: template }));
      await ok(workspace.put(slotPath(template, "preheader"), { value: "See you soon" }));
      await ok(workspace.put(slotPath(template, "body"), { value: "<p>Hi {{ firstName }}</p>" }));
    }
    return workspace;
  }

  test("Liquid outside the allowlist in a Shared Slot fails the publish, naming the Shared Slot", async () => {
    const workspace = await workspaceWithFooter();
    await ok(workspace.put(sharedPath("footer"), { value: "{% render 'x' %}" }));
    const error = await refusal(workspace);
    expect(error.code).toBe("liquid_not_allowed");
    expect(error.message).toMatch(/^Shared Slot "footer" \(en-US\): /);
  });

  test("a Shared Slot may only read variables every Template that reads it declares", async () => {
    const workspace = await workspaceWithFooter();
    await ok(
      workspace.put(`/v1/templates/${TEMPLATES[0]}`, {
        schema: {
          type: "object",
          properties: { firstName: { type: "string" }, preferencesUrl: { type: "string" } },
        },
        sample: { firstName: "Ada", preferencesUrl: "https://stayline.example/prefs" },
      }),
    );
    const footer = '<a href="{{ preferencesUrl }}">Manage preferences</a>';
    await ok(workspace.put(sharedPath("footer"), { value: footer }));

    const error = await refusal(workspace);
    const variables = error.checks.filter((check) => check.check === "variables");
    expect(variables).toEqual([
      expect.objectContaining({
        level: "error",
        template: TEMPLATES[1],
        message: `Shared Slot "footer" (en-US) uses preferencesUrl, which ${TEMPLATES[1]}'s schema doesn't declare. A Shared Slot may only use variables every Template that reads it declares.`,
      }),
    ]);

    // A Template with its own footer doesn't read the Shared Slot, so it needn't declare it.
    await ok(workspace.put(slotPath(TEMPLATES[1], "footer"), { value: "Goodbye" }));
    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);
    const html = (await render(api, workspace, TEMPLATES[0])).html;
    expect(html).toContain("Manage preferences");
  });

  test("a Shared Slot with no en-US value fails the publish once, not once per Template", async () => {
    const workspace = await workspaceWithFooter();
    await ok(workspace.put(sharedPath("footer", "fr"), { value: "Partenaire" }));
    const error = await refusal(workspace);
    expect(error.code).toBe("missing_default_locale");
    expect(error.checks.filter((check) => check.level === "error")).toEqual([
      expect.objectContaining({
        check: "slots",
        message:
          'Shared Slot "footer" has no en-US value. Every Slot needs one: it is where every locale falls back to.',
      }),
    ]);
  });

  test("a Shared Slot isn't a Template's body: one with no body still fails", async () => {
    const workspace = await workspaceWithFooter();
    await ok(workspace.put(sharedPath("footer"), { value: "Partnered with Stayline" }));
    await ok(workspace.delete(slotPath(TEMPLATES[1], "body")));
    const error = await refusal(workspace);
    expect(error.checks.filter((check) => check.level === "error")).toEqual([
      expect.objectContaining({
        template: TEMPLATES[1],
        message: `${TEMPLATES[1]} has no en-US body: write its "body" Slot`,
      }),
    ]);
  });

  test("a Slot the Layout reads that neither the Template nor the Shared Slots have is a warning", async () => {
    const workspace = await workspaceWithFooter();
    await ok(workspace.put(slotPath(TEMPLATES[0], "footer"), { value: "Only mine" }));
    const published = await workspace.owner.post("/v1/publish");
    expect(published.status).toBe(201);
    const { checks } = (await published.json()) as { checks: Check[] };
    expect(checks.filter((check) => check.check === "slots")).toEqual([
      {
        check: "slots",
        level: "warning",
        template: TEMPLATES[1],
        message: `${TEMPLATES[1]}: the Layout reads Slot "footer", but neither ${TEMPLATES[1]} nor the Shared Slots have it, so it prints nothing`,
      },
    ]);
  });

  test("a Shared Slot the Layout doesn't place is a warning", async () => {
    const workspace = await workspaceWithFooter();
    await ok(workspace.put(sharedPath("footer"), { value: "Partnered with Stayline" }));
    await ok(workspace.put(sharedPath("legal"), { value: "Small print" }));
    const published = await workspace.owner.post("/v1/publish");
    expect(published.status).toBe(201);
    const { checks } = (await published.json()) as { checks: Check[] };
    expect(checks).toContainEqual({
      check: "slots",
      level: "warning",
      message: `Shared Slot "legal" isn't placed by the Layout, so no email shows it`,
    });
  });

  test("subject and body are always a Template's own", async () => {
    const workspace = await api.createWorkspace("Stayline", classic);
    for (const slot of ["subject", "body", "el_a1b2c3.text"]) {
      expect((await workspace.put(sharedPath(slot), { value: "x" })).status).toBe(400);
    }
  });

  test("a push can't remove a variable a Shared Slot the Template reads still uses", async () => {
    const workspace = await workspaceWithFooter();
    const withUrl = {
      schema: {
        type: "object",
        properties: { firstName: { type: "string" }, preferencesUrl: { type: "string" } },
      },
      sample: { firstName: "Ada", preferencesUrl: "https://stayline.example/prefs" },
    };
    for (const template of TEMPLATES) await ok(workspace.put(`/v1/templates/${template}`, withUrl));
    await ok(
      workspace.put(sharedPath("footer"), { value: '<a href="{{ preferencesUrl }}">x</a>' }),
    );
    // This Template's own footer wins, so the Shared Slot doesn't hold its variables.
    await ok(workspace.put(slotPath(TEMPLATES[1], "footer"), { value: "Goodbye" }));
    const without = {
      schema: { type: "object", properties: { firstName: { type: "string" } } },
      sample: { firstName: "Ada" },
    };

    const refused = await workspace.put(`/v1/templates/${TEMPLATES[0]}`, without);
    expect(refused.status).toBe(409);
    const { error } = (await refused.json()) as {
      error: { code: string; message: string; slots: unknown[] };
    };
    expect(error.code).toBe("variables_in_use");
    expect(error.slots).toEqual([
      {
        template: TEMPLATES[0],
        slot: "footer",
        locale: "en-US",
        shared: true,
        variables: ["preferencesUrl"],
      },
    ]);
    expect(error.message).toContain('Shared Slot "footer" (en-US) uses preferencesUrl');
    await ok(workspace.put(`/v1/templates/${TEMPLATES[1]}`, without));
  });
});
