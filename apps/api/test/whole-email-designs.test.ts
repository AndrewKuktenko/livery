/**
 * A design owns the whole email (spec #50, ADR 0049): the default Layout is a shell around it,
 * the logo and the footer are Elements, an `html` Element holds hand-written HTML that can't run
 * anything, Element colours and the logo can be bound to the Brand (the Theme), and the plain-text
 * part is generated from the design unless a `plainText` Slot overrides it.
 */
import { eq } from "drizzle-orm";
import { createLivery, type RenderInput } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { withWorkspace } from "../src/db/client.ts";
import { slotOverrides } from "../src/db/schema.ts";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const template = "booking.confirmed";
const designPath = `/v1/templates/${template}/body-design`;
const slotPath = (slot: string, locale = "en-US") =>
  `/v1/templates/${template}/slots/${slot}/${locale}`;
const schema = {
  type: "object",
  properties: { firstName: { type: "string" }, bookingId: { type: "string" } },
};
const sample = { firstName: "Ada", bookingId: "B-1042" };

/** An html Element. */
function htmlElement(id: string) {
  return { id, type: "html" };
}

async function ok(response: Promise<Response>): Promise<Response> {
  const settled = await response;
  if (settled.status >= 300) throw new Error(`${settled.status}: ${await settled.text()}`);
  return settled;
}

describe("a design owns the whole email", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /** A Workspace with one Template and a subject, its design `elements` and Slots `slots`. */
  async function designed(
    elements: unknown[],
    slots: Record<string, string> = {},
  ): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Harbour");
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(workspace.put(designPath, { design: { version: 1, elements } }));
    for (const [slot, value] of Object.entries(slots)) {
      await ok(workspace.put(slotPath(slot), { value }));
    }
    return workspace;
  }

  async function render(workspace: WorkspaceSession, input: Partial<RenderInput> = {}) {
    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      return await livery.render({ template, data: sample, ...input });
    } finally {
      livery.close();
    }
  }

  /** A Workspace with one Template written from code: a subject and a body, no design. */
  async function pushed(body: string): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Harbour");
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(workspace.put(slotPath("body"), { value: body }));
    await ok(workspace.put("/v1/theme/logoUrl", { value: "https://cdn.harbour.example/a.png" }));
    await ok(workspace.put("/v1/theme/senderName", { value: "Harbour" }));
    return workspace;
  }

  test("any plan writes a design: the designer is every Workspace's only editor", async () => {
    const workspace = await api.createWorkspace("Free plan");
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    const written = await workspace.put(designPath, {
      design: { version: 1, elements: [{ id: "el_hi", type: "text" }] },
    });
    expect(written.status).toBe(200);
  });

  test("the default Layout is a shell: no logo, header image or footer of its own", async () => {
    const workspace = await designed([{ id: "el_hi", type: "text" }], {
      "el_hi.text": "<p>Hi {{ firstName }}</p>",
    });
    await ok(workspace.put("/v1/theme/logoUrl", { value: "https://cdn.harbour.example/logo.png" }));
    await ok(
      workspace.put("/v1/theme/headerImageUrl", { value: "https://cdn.harbour.example/top.png" }),
    );
    await ok(workspace.put("/v1/theme/footer", { value: "Harbour Ltd, 1 Quay Street" }));
    await ok(workspace.owner.post("/v1/publish"));

    const { html } = await render(workspace);
    expect(html).toContain("<p>Hi Ada</p>");
    expect(html).not.toContain("logo.png");
    expect(html).not.toContain("top.png");
    expect(html).not.toContain("Harbour Ltd");
  });

  describe("an email pushed with no design (ADR 0076)", () => {
    test("publishes as the designer opens it: the Theme's logo, the body, then a footer", async () => {
      const workspace = await pushed("<p>Hi {{ firstName }}, see you soon.</p>");
      await ok(workspace.owner.post("/v1/publish"));

      const { html, text } = await render(workspace);
      const logo = html.indexOf("https://cdn.harbour.example/a.png");
      const body = html.indexOf("<p>Hi Ada, see you soon.</p>");
      const footer = html.indexOf("Harbour · Questions? Just reply to this email.");
      expect(logo).toBeGreaterThan(-1);
      expect(body).toBeGreaterThan(logo);
      expect(footer).toBeGreaterThan(body);
      expect(text).toBe("Hi Ada, see you soon.\n\nHarbour · Questions? Just reply to this email.");
      // Nothing was stored: the design is still the one the editor opens it with.
      expect(await (await workspace.get(designPath)).json()).toMatchObject({ design: null });
    });

    test("the Theme's footer text is its footer, and a body with Liquid tags is kept as written", async () => {
      const workspace = await pushed("{% if firstName %}<p>Hi {{ firstName }}</p>{% endif %}");
      await ok(workspace.put("/v1/theme/footer", { value: "Harbour Ltd, 1 Quay Street" }));
      await ok(workspace.owner.post("/v1/publish"));

      const { text } = await render(workspace);
      expect(text).toBe("Hi Ada\n\nHarbour Ltd, 1 Quay Street");
    });

    test("a Layout that draws the logo and the footer keeps the body as it always placed it", async () => {
      const workspace = await pushed("<p>Hi {{ firstName }}</p>");
      const { mjml } = (await (await workspace.get("/v1/layout")).json()) as { mjml: string };
      const drawn = mjml.replace(
        "<mj-text>{{ slot.body }}</mj-text>",
        '<mj-image src="{{ theme.logoUrl }}" alt="" /><mj-text>{{ slot.body }}</mj-text><mj-text>{{ theme.footer }}</mj-text>',
      );
      await ok(workspace.put("/v1/layout", { mjml: drawn }));
      await ok(workspace.owner.post("/v1/publish"));

      const { text } = await render(workspace);
      expect(text).toBe("Hi Ada");
    });
  });

  describe("the logo Element", () => {
    test("shows the Theme's logo by default, linked where it says, sized and aligned", async () => {
      const workspace = await designed([
        { id: "el_logo", type: "logo", href: "https://harbour.example", width: 140 },
        { id: "el_hi", type: "text" },
      ]);
      await ok(workspace.put("/v1/theme/logoUrl", { value: "https://cdn.harbour.example/a.png" }));
      await ok(workspace.put("/v1/theme/senderName", { value: "Harbour" }));
      await ok(workspace.put(slotPath("el_hi.text"), { value: "Hi" }));
      await ok(workspace.owner.post("/v1/publish"));

      const { html } = await render(workspace);
      expect(html).toMatch(/<a\s+href="https:\/\/harbour.example"[^>]*>\s*<img\s+alt="Harbour"/);
      expect(html).toMatch(/<img[^>]*src="https:\/\/cdn.harbour.example\/a.png"[^>]*width="140"/);
    });

    test("a fixed image replaces the Theme's, and with no logo anywhere it shows nothing", async () => {
      const fixed = await designed([
        { id: "el_logo", type: "logo", src: "https://cdn.harbour.example/own.png", alt: "Ours" },
        { id: "el_hi", type: "text" },
      ]);
      await ok(fixed.put("/v1/theme/logoUrl", { value: "https://cdn.harbour.example/a.png" }));
      await ok(fixed.put(slotPath("el_hi.text"), { value: "Hi" }));
      await ok(fixed.owner.post("/v1/publish"));
      const own = await render(fixed);
      expect(own.html).toMatch(
        /<img[^>]*alt="Ours"[^>]*src="https:\/\/cdn.harbour.example\/own.png"/,
      );
      expect(own.html).not.toContain("a.png");

      const none = await designed(
        [
          { id: "el_logo", type: "logo" },
          { id: "el_hi", type: "text" },
        ],
        {
          "el_hi.text": "Hi",
        },
      );
      await ok(none.owner.post("/v1/publish"));
      const { html } = await render(none);
      expect(html).toContain("Hi");
      expect(html).not.toContain("<img");
    });
  });

  describe("the html Element", () => {
    test("sends its HTML as written, Liquid included", async () => {
      const workspace = await designed([htmlElement("el_raw")], {
        "el_raw.html":
          '<table role="presentation"><tr><td style="padding:4px">Hi {{ firstName }}</td></tr></table>',
      });
      await ok(workspace.owner.post("/v1/publish"));

      const email = await render(workspace);
      expect(email.html).toContain('<td style="padding:4px">Hi Ada</td>');
      expect(email.text).toContain("Hi Ada");
    });

    test.each([
      ["a script", "<p>Hi</p><script>alert(1)</script>"],
      ["a script in another case", "<SCRIPT src='https://evil.example/x.js'></SCRIPT>"],
      [
        "an event handler",
        '<img src="https://cdn.harbour.example/a.png" alt="" onerror="alert(1)">',
      ],
      ["a javascript: URL", '<a href=" JavaScript:alert(1)">Go</a>'],
      ["an encoded javascript: URL", '<a href="jav&#x61;script:alert(1)">Go</a>'],
      ["an iframe", '<iframe src="https://evil.example"></iframe>'],
    ])("refuses %s when it's written", async (_, value) => {
      const workspace = await designed([htmlElement("el_raw")]);
      const written = await workspace.put(slotPath("el_raw.html"), { value });
      expect(written.status).toBe(400);
      expect(await written.json()).toMatchObject({ error: { code: "html_not_allowed" } });
    });

    test("a publish refuses HTML that runs something, however it was stored", async () => {
      const workspace = await designed([htmlElement("el_raw")], { "el_raw.html": "<p>Fine</p>" });
      // Stored straight in the database, as if written before the check existed.
      await withWorkspace(api.db, workspace.workspaceId, (tx) =>
        tx
          .update(slotOverrides)
          .set({ value: '<p onclick="steal()">Hi</p>' })
          .where(eq(slotOverrides.slot, "el_raw.html")),
      );
      const published = await workspace.owner.post("/v1/publish");
      expect(published.status).toBe(422);
      const body = (await published.json()) as { error: { message: string } };
      expect(body.error.message).toMatch(/el_raw.*onclick/);
    });
  });

  describe("Theme bindings", () => {
    test("a Theme change shows in the emails whose Elements are bound to it, once published", async () => {
      const workspace = await designed(
        [
          { id: "el_logo", type: "logo" },
          {
            id: "el_band",
            type: "section",
            style: { backgroundColor: "theme.primaryColor", padding: "8px 0px" },
            children: [{ id: "el_title", type: "text", style: { color: "theme.backgroundColor" } }],
          },
          // Absent colours are the Theme's too.
          { id: "el_cta", type: "button", url: "https://harbour.example" },
          {
            id: "el_own",
            type: "button",
            url: "https://harbour.example",
            style: { buttonColor: "#123456" },
          },
        ],
        { "el_title.text": "Welcome", "el_cta.label": "Book", "el_own.label": "Own" },
      );
      const publishTheme = async (fields: Record<string, string>) => {
        for (const [field, value] of Object.entries(fields)) {
          await ok(workspace.put(`/v1/theme/${field}`, { value }));
        }
        await ok(workspace.owner.post("/v1/publish"));
        return (await render(workspace)).html;
      };

      const before = await publishTheme({
        primaryColor: "#0a7d5c",
        backgroundColor: "#fafafa",
        logoUrl: "https://cdn.harbour.example/old.png",
      });
      expect(before).toContain("old.png");
      expect(before).toMatch(/background-color:#0a7d5c/);
      expect(before).toMatch(/color:#fafafa;[^>]*>Welcome/);
      expect(before).toMatch(/background:#0a7d5c;[^>]*>\s*Book/);

      const after = await publishTheme({
        primaryColor: "#b45309",
        backgroundColor: "#fff7ed",
        logoUrl: "https://cdn.harbour.example/new.png",
      });
      expect(after).toContain("new.png");
      expect(after).not.toContain("old.png");
      expect(after).not.toContain("#0a7d5c");
      expect(after).toMatch(/background-color:#b45309/);
      expect(after).toMatch(/color:#fff7ed;[^>]*>Welcome/);
      expect(after).toMatch(/background:#b45309;[^>]*>\s*Book/);
      // An Element's own colour stays its own.
      expect(after).toMatch(/background:#123456;[^>]*>\s*Own/);
    });

    test("an image and a section's background bound to the Theme's logo show it, as it is at each publish", async () => {
      const workspace = await designed(
        [
          { id: "el_pic", type: "image", src: "theme.logoUrl", href: "https://harbour.example" },
          {
            id: "el_band",
            type: "section",
            style: { backgroundImage: "theme.logoUrl", backgroundColor: "#0a7d5c" },
            children: [{ id: "el_title", type: "text" }],
          },
        ],
        { "el_pic.alt": "Harbour", "el_title.text": "Welcome" },
      );
      await ok(
        workspace.put("/v1/theme/logoUrl", { value: "https://cdn.harbour.example/old.png" }),
      );
      await ok(workspace.owner.post("/v1/publish"));
      const before = (await render(workspace)).html;
      expect(before).toMatch(/<img[^>]*src="https:\/\/cdn.harbour.example\/old.png"/);
      expect(before).toMatch(/background[^;"]*url\('?https:\/\/cdn.harbour.example\/old.png/);
      expect(before).not.toContain("theme.logoUrl");

      await ok(
        workspace.put("/v1/theme/logoUrl", { value: "https://cdn.harbour.example/new.png" }),
      );
      await ok(workspace.owner.post("/v1/publish"));
      const after = (await render(workspace)).html;
      expect(after).toMatch(/<img[^>]*src="https:\/\/cdn.harbour.example\/new.png"/);
      expect(after).not.toContain("old.png");
    });

    test("with no logo in the Theme, an image bound to it and a background bound to it show nothing", async () => {
      const workspace = await designed(
        [
          { id: "el_pic", type: "image", src: "theme.logoUrl" },
          {
            id: "el_band",
            type: "section",
            style: { backgroundImage: "theme.logoUrl" },
            children: [{ id: "el_title", type: "text" }],
          },
        ],
        { "el_pic.alt": "Harbour", "el_title.text": "Welcome" },
      );
      const published = await workspace.owner.post("/v1/publish");
      expect(published.status).toBe(201);
      const { checks } = (await published.json()) as { checks: { check: string }[] };
      // Only the preview text (none written): nothing about the image or its alt text.
      expect(checks.map(({ check }) => check)).toEqual(["preview_text"]);

      const { html } = await render(workspace);
      expect(html).toContain("Welcome");
      expect(html).not.toContain("<img");
      expect(html).not.toContain("theme.logoUrl");
    });

    test("a Theme colour is one of the Theme's colours: anything else under theme. is refused", async () => {
      const workspace = await api.createWorkspace("Typo");
      await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
      const written = await workspace.put(designPath, {
        design: {
          version: 1,
          elements: [{ id: "el_hi", type: "text", style: { color: "theme.footer" } }],
        },
      });
      expect(written.status).toBe(400);
    });
  });

  describe("the plain-text part", () => {
    test("is generated from the design, with the logo left out", async () => {
      const workspace = await designed(
        [
          { id: "el_logo", type: "logo" },
          { id: "el_hi", type: "text" },
          { id: "el_cta", type: "button", url: "https://harbour.example/b/{{ bookingId }}" },
        ],
        { "el_hi.text": "<p>Hi {{ firstName }}</p>", "el_cta.label": "See booking" },
      );
      await ok(workspace.put("/v1/theme/logoUrl", { value: "https://cdn.harbour.example/a.png" }));
      await ok(workspace.owner.post("/v1/publish"));

      const { text } = await render(workspace);
      expect(text).toContain("Hi Ada");
      expect(text).toContain("See booking [https://harbour.example/b/B-1042]");
      expect(text).not.toContain("a.png");
    });

    test("a plainText Slot replaces it, Liquid and all", async () => {
      const workspace = await designed([{ id: "el_hi", type: "text" }], {
        "el_hi.text": "<p>Hi {{ firstName }}</p>",
        plainText: "Hello {{ firstName }}, your booking is {{ bookingId }}.",
      });
      const published = await ok(workspace.owner.post("/v1/publish"));
      const { checks } = (await published.json()) as { checks: { message: string }[] };
      // It's shown (as the text part), so nothing says it isn't placed.
      expect(checks.filter((check) => check.message.includes("plainText"))).toEqual([]);

      const { text, html } = await render(workspace);
      expect(text).toBe("Hello Ada, your booking is B-1042.");
      expect(html).toContain("<p>Hi Ada</p>");
    });
  });
});
