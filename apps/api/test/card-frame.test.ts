/**
 * The Brand sets the email's width and the card's frame (docs/adr/0088, docs/adr/0090): the
 * Theme's `emailWidth`, and its card's corners, border, padding and the page shown above and below
 * it, which the default Layout reads. With none set the email is as it was (the golden files),
 * and a Workspace on a default Layout of before has no Layout change waiting.
 */
import { DEFAULT_LAYOUT } from "@livery/compile";
import { layoutBody, PAST_DEFAULT_LAYOUTS } from "@livery/contract";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const template = "booking.confirmed";
const slotPath = (slot: string) => `/v1/templates/${template}/slots/${slot}/en-US`;
const schema = { type: "object", properties: { firstName: { type: "string" } } };
const sample = { firstName: "Ada" };

async function ok(response: Promise<Response>): Promise<Response> {
  const settled = await response;
  if (settled.status >= 300) throw new Error(`${settled.status}: ${await settled.text()}`);
  return settled;
}

describe("the Theme's email width and card frame", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /** A Workspace with one designed Template (one line of text), not published. */
  async function drafted(
    theme: Record<string, string> = {},
    layout?: string,
  ): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Harbour", layout ? { layout } : undefined);
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(
      workspace.put(`/v1/templates/${template}/body-design`, {
        design: { version: 1, elements: [{ id: "el_hi", type: "text" }] },
      }),
    );
    await ok(workspace.put(slotPath("el_hi.text"), { value: "<p>Hi {{ firstName }}</p>" }));
    for (const [field, value] of Object.entries(theme)) {
      await ok(workspace.put(`/v1/theme/${field}`, { value }));
    }
    return workspace;
  }

  async function published(theme: Record<string, string> = {}): Promise<WorkspaceSession> {
    const workspace = await drafted(theme);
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

  test("an email is 600 px wide on a square card with no border until the Theme says otherwise", async () => {
    const workspace = await published();
    expect(await (await workspace.get("/v1/theme")).json()).toMatchObject({
      fields: {
        emailWidth: { value: "600", source: "default" },
        cardRadius: { value: "0", source: "default" },
        cardBorderWidth: { value: "0", source: "default" },
        cardPadding: { value: "20", source: "default" },
        cardMargin: { value: "0", source: "default" },
      },
    });
    const email = await html(workspace);
    expect(email).toContain("max-width:600px");
    expect(email).not.toContain("border-radius");
    expect(email).not.toMatch(/border:\d+px solid/);
  });

  test("the Theme's width is the email's: its card, and what Outlook is told", async () => {
    const email = await html(await published({ emailWidth: "700" }));
    expect(email).toContain("max-width:700px");
    expect(email).toContain('style="width:700px;"');
    expect(email).not.toContain("600px");
  });

  test("the card takes the Theme's corners, border and padding", async () => {
    const email = await html(
      await published({
        cardRadius: "16",
        cardBorderWidth: "1",
        cardBorderColor: "#d4d4d8",
        cardPadding: "0",
      }),
    );
    expect(email).toContain("border-radius:16px");
    expect(email).toContain("border:1px solid #d4d4d8");
    expect(email).toMatch(/border:1px solid #d4d4d8;[^"]*padding:0px 0;/);
  });

  test("the page shows above and below the card for as much as the Theme says", async () => {
    const email = await html(await published({ cardMargin: "32" }));
    const spacers = email.match(/style="height:32px;line-height:32px;"/g) ?? [];
    expect(spacers).toHaveLength(2);
    expect(email.indexOf("height:32px")).toBeLessThan(email.indexOf("Hi Ada"));
    expect(email.lastIndexOf("height:32px")).toBeGreaterThan(email.indexOf("Hi Ada"));
  });

  test("the page shows beside the card too, on a screen narrower than the card and the space around it", async () => {
    const workspace = await drafted({ emailWidth: "700", cardMargin: "20" });
    // A Box outside the card splits it in two: both halves keep the space beside them.
    await ok(
      workspace.put(`/v1/templates/${template}/body-design`, {
        design: {
          version: 1,
          elements: [
            { id: "el_hi", type: "text" },
            { id: "el_out", type: "section", outside: true, children: [] },
            { id: "el_bye", type: "text" },
          ],
        },
      }),
    );
    await ok(workspace.put(slotPath("el_bye.text"), { value: "<p>Bye</p>" }));
    await ok(workspace.owner.post("/v1/publish"));
    const email = await html(workspace);
    const head = email.slice(0, email.indexOf("</head>"));
    // 700 + 20 + 20: from 739px down, the card is 20px in from each side.
    expect(head).toContain(
      "@media only screen and (max-width:739px){.lv-card{margin-left:20px!important;margin-right:20px!important}}",
    );
    const body = email.slice(email.indexOf("<body"));
    expect(body.match(/class="lv-card"/g)).toHaveLength(2);
  });

  test("with no space around the card, it has no side rule", async () => {
    const email = await html(await published({ emailWidth: "700" }));
    expect(email).not.toContain("lv-card");
  });

  test.each([
    ["emailWidth", "479"],
    ["emailWidth", "801"],
    ["emailWidth", "700px"],
    ["emailWidth", "wide"],
    ["cardRadius", "41"],
    ["cardRadius", "-1"],
    ["cardBorderWidth", "9"],
    ["cardBorderColor", "red; x"],
    ["cardBorderColor", "#e5e7ebff"],
    ["cardPadding", "81"],
    ["cardMargin", "1.5"],
  ])("a %s of %j is refused", async (field, value) => {
    const workspace = await api.createWorkspace("Harbour");
    const refused = await workspace.put(`/v1/theme/${field}`, { value });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: { code: "invalid_request" } });
    const owner = workspace.owner.in("");
    const account = await owner.put(`/v1/accounts/${workspace.accountId}/theme/${field}`, {
      value,
    });
    expect(account.status).toBe(400);
  });

  test("an Account's width and frame are each new Workspace's, with nothing waiting", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const owner = maple.owner.in("");
    for (const [field, value] of Object.entries({ emailWidth: "700", cardRadius: "12" })) {
      await ok(owner.put(`/v1/accounts/${maple.accountId}/theme/${field}`, { value }));
    }
    const created = await ok(owner.post("/v1/workspaces", { name: "Harbor Lodge" }));
    const { workspaceId } = (await created.json()) as { workspaceId: string };
    const harbor = owner.in(workspaceId);
    expect(await (await harbor.get("/v1/theme")).json()).toMatchObject({
      fields: {
        emailWidth: { value: "700", source: "workspace" },
        cardRadius: { value: "12", source: "workspace" },
      },
    });
    expect(await (await harbor.get("/v1/drafts/status")).json()).toEqual({
      publishedVersion: null,
      unpublishedChanges: false,
    });
  });

  test.each(PAST_DEFAULT_LAYOUTS.map((layout, index) => [index + 1, layout] as const))(
    "a Workspace published on default Layout %i of before has no Layout change waiting, and its width reaches its emails",
    async (_index, past) => {
      // As it was before the default Layout read the width: stored, and published.
      const workspace = await drafted({}, past);
      await ok(workspace.owner.post("/v1/publish"));
      const before = await html(workspace);
      // It stays stored as it was, and is read as today's default: nothing waits.
      expect(await (await workspace.get("/v1/drafts/status")).json()).toMatchObject({
        unpublishedChanges: false,
      });
      expect(await (await workspace.get("/v1/layout")).json()).toEqual({ mjml: DEFAULT_LAYOUT });

      await ok(workspace.put("/v1/theme/emailWidth", { value: "700" }));
      await ok(workspace.owner.post("/v1/publish"));
      const version = (await (await ok(workspace.get("/v1/versions/2"))).json()) as {
        diff: unknown;
      };
      expect(version.diff).toMatchObject({
        added: ["theme/emailWidth"],
        changed: [],
        removed: [],
      });
      const after = await html(workspace);
      expect(after).toContain("max-width:700px");
      // The same email but for its width (and the widths MJML works out from it).
      expect(after.replaceAll("700", "600").replaceAll("650", "550")).toBe(before);
    },
  );

  test("the canvas reads the card's frame from the default Layout", async () => {
    const workspace = await api.createWorkspace("Harbour");
    const { mjml } = (await (await workspace.get("/v1/layout")).json()) as { mjml: string };
    const defaults = {
      cardColor: "#ffffff",
      emailWidth: "600",
      cardRadius: "0",
      cardBorderWidth: "0",
      cardBorderColor: "#e5e7eb",
      cardPadding: "20",
      cardMargin: "0",
    };
    expect(layoutBody(mjml, defaults)).toEqual({ backgroundColor: "#ffffff", padding: "20px 0" });
    expect(
      layoutBody(mjml, {
        ...defaults,
        emailWidth: "700",
        cardRadius: "16",
        cardBorderWidth: "2",
        cardPadding: "0",
        cardMargin: "24",
      }),
    ).toEqual({
      backgroundColor: "#ffffff",
      padding: "0px 0",
      borderRadius: "16px",
      border: "2px solid #e5e7eb",
      width: 700,
      margin: 24,
    });
  });
});
