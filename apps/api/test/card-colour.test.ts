/**
 * The Brand sets the card's colour (docs/adr/0081): the default Layout draws the email on a card
 * in the Theme's `cardColor`, white until a Workspace picks its own, and a block's colour can be
 * bound to it (`theme.cardColor`) like the Brand's other colours.
 */
import { readFile } from "node:fs/promises";
import { DEFAULT_LAYOUT } from "@livery/compile";
import type { Drafts } from "@livery/contract";
import { eq, sql } from "drizzle-orm";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { withWorkspace } from "../src/db/client.ts";
import { layouts } from "../src/db/schema.ts";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

/** The default Layout as every Workspace had it before the card had a colour: a white card. */
const WHITE_CARD_LAYOUT = `<mjml>
  <mj-head>
    <mj-title>{{ slot.subject }}</mj-title>
    {% if slot.preheader != "" %}<mj-preview>{{ slot.preheader }}</mj-preview>{% endif %}
    <mj-attributes>
      <mj-all font-family="{{ theme.fontFamily }}" />
      <mj-text color="{{ theme.textColor }}" font-size="16px" line-height="24px" />
    </mj-attributes>
    <mj-style>
      a { color: {{ theme.primaryColor }}; }
    </mj-style>
  </mj-head>
  <mj-body background-color="{{ theme.backgroundColor }}">
    <mj-section background-color="#ffffff">
      <mj-column>
        <mj-text>{{ slot.body }}</mj-text>
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>
`;

/** A Layout a developer wrote: the default's, with a line under the card. */
const CUSTOM_LAYOUT = WHITE_CARD_LAYOUT.replace(
  "</mj-section>",
  "</mj-section>\n    <mj-section><mj-column><mj-text>Ours</mj-text></mj-column></mj-section>",
);

/**
 * The default Layout the card colour migration wrote: the card in the Theme's colour, before the
 * default read the email's width and the card's frame (docs/adr/0088). A past default now too.
 */
const CARD_COLOUR_LAYOUT = WHITE_CARD_LAYOUT.replace(
  '<mj-section background-color="#ffffff">',
  '<mj-section background-color="{{ theme.cardColor }}">',
);

/** The migrations a deploy runs over Workspaces made before the card had a colour. */
const CARD_COLOUR = "20261110005845_layout_card_colour";
const NO_WAITING_LAYOUT = "20261110122615_layout_card_colour_nothing_waiting";

const template = "booking.confirmed";
const slotPath = (slot: string) => `/v1/templates/${template}/slots/${slot}/en-US`;
const schema = { type: "object", properties: { firstName: { type: "string" } } };
const sample = { firstName: "Ada" };

async function ok(response: Promise<Response>): Promise<Response> {
  const settled = await response;
  if (settled.status >= 300) throw new Error(`${settled.status}: ${await settled.text()}`);
  return settled;
}

/** The `<table>` MJML draws the card (the 600px section) as, with its attributes. */
const CARD = /<table[^>]*style="width:600px;"[^>]*>/;

/** The draft paths a publish would change: what its Publish dialogs have to offer. */
async function waiting(workspace: WorkspaceSession): Promise<string[]> {
  const drafts = (await (await ok(workspace.get("/v1/drafts"))).json()) as Drafts;
  const { added, changed, removed } = drafts.changes;
  return [...added, ...changed, ...removed];
}

describe("the Theme's card colour", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /** A Workspace with one designed Template, published with `theme` set first. */
  async function published(
    theme: Record<string, string>,
    elements: unknown[] = [{ id: "el_hi", type: "text" }],
  ): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Harbour");
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(
      workspace.put(`/v1/templates/${template}/body-design`, { design: { version: 1, elements } }),
    );
    await ok(workspace.put(slotPath("el_hi.text"), { value: "<p>Hi {{ firstName }}</p>" }));
    for (const [field, value] of Object.entries(theme)) {
      await ok(workspace.put(`/v1/theme/${field}`, { value }));
    }
    await ok(workspace.owner.post("/v1/publish"));
    return workspace;
  }

  async function html(workspace: WorkspaceSession): Promise<string> {
    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      return (await livery.render({ template, data: sample })).html;
    } finally {
      livery.close();
    }
  }

  /** Runs one migration's SQL over a Workspace's rows, as the deploy that brought it did. */
  async function migrate(workspace: WorkspaceSession, migration: string): Promise<void> {
    const file = new URL(`../drizzle/${migration}/migration.sql`, import.meta.url);
    const statements = (await readFile(file, "utf8")).split("--> statement-breakpoint");
    await withWorkspace(api.db, workspace.workspaceId, async (tx) => {
      for (const statement of statements) await tx.execute(sql.raw(statement));
    });
  }

  async function storedLayout(workspace: WorkspaceSession): Promise<string> {
    const [row] = await withWorkspace(api.db, workspace.workspaceId, (tx) =>
      tx
        .select({ mjml: layouts.mjml })
        .from(layouts)
        .where(eq(layouts.workspaceId, workspace.workspaceId)),
    );
    return row!.mjml;
  }

  /** A Workspace made, and published, before the card had a colour, with `layout` stored. */
  async function publishedBefore(
    layout = WHITE_CARD_LAYOUT,
    { recordedAsStored = false } = {},
  ): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Harbour", { layout });
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(
      workspace.put(`/v1/templates/${template}/body-design`, {
        design: { version: 1, elements: [{ id: "el_hi", type: "text" }] },
      }),
    );
    await ok(workspace.put(slotPath("el_hi.text"), { value: "<p>Hi {{ firstName }}</p>" }));
    await ok(workspace.owner.post("/v1/publish"));
    // A publish records a default Layout of before as today's now. One made back then recorded
    // it as it was stored, which no route can write any more: a Version like those, after it
    // (it has no bundle, so only for a test that renders nothing).
    if (!recordedAsStored) return workspace;
    await withWorkspace(api.db, workspace.workspaceId, (tx) =>
      tx.execute(sql`
        INSERT INTO "versions" ("workspace_id", "number", "bundle_sha256", "author_type", "author_id", "source", "diff", "checks")
        SELECT "workspace_id", "number" + 1, "bundle_sha256", "author_type", "author_id",
          jsonb_set("source", '{layout}', to_jsonb(${layout}::text)),
          '{"added":[],"changed":[],"removed":[]}'::jsonb, "checks"
        FROM "versions" WHERE "workspace_id" = ${workspace.workspaceId}
      `),
    );
    return workspace;
  }

  describe("in a Workspace published before the card had a colour", () => {
    test("nothing waits after the deploy, and a card colour published from its Theme page is the card's", async () => {
      const workspace = await publishedBefore();
      await migrate(workspace, CARD_COLOUR);
      await migrate(workspace, NO_WAITING_LAYOUT);
      // Nobody changed anything: no Publish dialog has a Layout to take along.
      expect(await waiting(workspace)).toEqual([]);
      expect(await (await workspace.get("/v1/drafts/status")).json()).toMatchObject({
        unpublishedChanges: false,
      });
      expect(CARD.exec(await html(workspace))?.[0]).toContain('bgcolor="#ffffff"');

      // Its Layout page shows the card in the Brand's colour; saved back as shown, nothing waits.
      const shown = (await (await ok(workspace.get("/v1/layout"))).json()) as { mjml: string };
      expect(shown.mjml).toBe(DEFAULT_LAYOUT);
      await ok(workspace.put("/v1/layout", { mjml: shown.mjml }));
      expect(await waiting(workspace)).toEqual([]);

      await ok(workspace.put("/v1/theme/cardColor", { value: "#fdf6ec" }));
      expect(await waiting(workspace)).toEqual(["theme/cardColor"]);
      // Brand's own Publish: the Theme alone.
      await ok(
        workspace.owner.post("/v1/publish", {
          only: { templates: [], theme: true, layout: false, details: false },
        }),
      );
      expect(CARD.exec(await html(workspace))?.[0]).toContain('bgcolor="#fdf6ec"');
      expect(await waiting(workspace)).toEqual([]);
    });

    test("the card colour migration gives the white-card default Layout the Theme's card colour", async () => {
      const workspace = await api.createWorkspace("Harbour", { layout: WHITE_CARD_LAYOUT });
      const custom = await api.createWorkspace("Maple", { layout: CUSTOM_LAYOUT });
      await migrate(workspace, CARD_COLOUR);
      await migrate(custom, CARD_COLOUR);
      expect(await storedLayout(workspace)).toBe(CARD_COLOUR_LAYOUT);
      expect(await storedLayout(custom)).toBe(CUSTOM_LAYOUT);
      // Run again, it changes nothing.
      await migrate(workspace, CARD_COLOUR);
      expect(await storedLayout(workspace)).toBe(CARD_COLOUR_LAYOUT);
      // Stored as a default of before, it's read as today's: nothing waits.
      expect(await waiting(workspace)).toEqual([]);
    });

    test("the clean-up migration takes back only the Layout drafts nobody made", async () => {
      // Published with the white card, then given the new default as a draft by the deploy.
      const live = await publishedBefore(WHITE_CARD_LAYOUT, { recordedAsStored: true });
      await migrate(live, CARD_COLOUR);
      // A default Layout of before is read as today's on both sides, so even here nothing waits.
      expect(await waiting(live)).toEqual([]);
      // Never live: the new default is its starting point's, so nothing waits.
      const fresh = await api.createWorkspace("Fresh", { layout: WHITE_CARD_LAYOUT });
      await migrate(fresh, CARD_COLOUR);
      // A developer's own Layout, live, then edited.
      const custom = await publishedBefore(CUSTOM_LAYOUT);
      const edited = CUSTOM_LAYOUT.replace("Ours", "Ours, edited");
      await ok(custom.put("/v1/layout", { mjml: edited }));
      // Published with the white card, then published again after the deploy: its newest Version
      // records today's default, so its stored Layout is left as the deploy made it.
      const taken = await publishedBefore();
      await migrate(taken, CARD_COLOUR);
      await ok(taken.put(slotPath("subject"), { value: "Your booking is confirmed" }));
      await ok(taken.owner.post("/v1/publish"));

      for (const workspace of [live, fresh, custom, taken]) {
        await migrate(workspace, NO_WAITING_LAYOUT);
        await migrate(workspace, NO_WAITING_LAYOUT);
      }
      expect(await storedLayout(live)).toBe(WHITE_CARD_LAYOUT);
      expect(await waiting(live)).toEqual([]);
      expect(await storedLayout(fresh)).toBe(CARD_COLOUR_LAYOUT);
      expect(await waiting(fresh)).toEqual([]);
      expect(await storedLayout(custom)).toBe(edited);
      expect(await waiting(custom)).toEqual(["layout"]);
      expect(await storedLayout(taken)).toBe(CARD_COLOUR_LAYOUT);
      expect(await waiting(taken)).toEqual([]);
    });
  });

  test("the card is white until the Theme picks a colour", async () => {
    const workspace = await published({});
    expect(await (await workspace.get("/v1/theme")).json()).toMatchObject({
      fields: { cardColor: { value: "#ffffff", source: "default" } },
    });
    const card = CARD.exec(await html(workspace))?.[0];
    expect(card).toContain('bgcolor="#ffffff"');
  });

  test("the Theme's card colour is the card's, around the design, on its page colour", async () => {
    const workspace = await published({ cardColor: "#fdf6ec", backgroundColor: "#1e293b" });
    const email = await html(workspace);
    const card = CARD.exec(email)?.[0];
    expect(card).toContain('bgcolor="#fdf6ec"');
    expect(email).not.toContain("#ffffff");
    expect(email).toContain("#1e293b");
  });

  test("a block bound to the card colour takes the Theme's, as it is at each publish", async () => {
    const workspace = await published({ cardColor: "#fdf6ec" }, [
      {
        id: "el_band",
        type: "section",
        style: { backgroundColor: "theme.primaryColor" },
        children: [{ id: "el_hi", type: "text", style: { color: "theme.cardColor" } }],
      },
    ]);
    expect(await html(workspace)).toMatch(/color:#fdf6ec;[^>]*>\s*<p>Hi Ada/);

    await ok(workspace.put("/v1/theme/cardColor", { value: "#eef2ff" }));
    await ok(workspace.owner.post("/v1/publish"));
    expect(await html(workspace)).toMatch(/color:#eef2ff;[^>]*>\s*<p>Hi Ada/);
  });

  test("an Account's card colour is each new Workspace's, live from the start", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const owner = maple.owner.in("");
    await ok(owner.put(`/v1/accounts/${maple.accountId}/theme/cardColor`, { value: "#fdf6ec" }));
    const created = await ok(owner.post("/v1/workspaces", { name: "Harbor Lodge" }));
    const { workspaceId } = (await created.json()) as { workspaceId: string };
    const harbor = owner.in(workspaceId);
    expect(await (await harbor.get("/v1/theme")).json()).toMatchObject({
      fields: { cardColor: { value: "#fdf6ec", source: "workspace" } },
    });
    // The starting point has it and the default Layout: nothing waits.
    expect(await (await harbor.get("/v1/drafts/status")).json()).toEqual({
      publishedVersion: null,
      unpublishedChanges: false,
    });
  });
});
