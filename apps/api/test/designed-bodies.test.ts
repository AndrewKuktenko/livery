/**
 * Publishing Body designs (spec #27, "Body design model"): a resolved design compiles into the
 * email in the place of `{{ slot.body }}`, its checks block a broken design, and the Version diff
 * names the Elements a publish changed. These Workspaces have the classic Layout, a custom one
 * with a header and a footer around the body, which a design splits around its columns and
 * sections (ADR 0042); the default shell is whole-email-designs.test.ts's.
 */
import { createLivery, type RenderInput } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";
import { classic } from "./fixtures/classic-layout.ts";

const template = "booking.confirmed";
const designPath = `/v1/templates/${template}/body-design`;
const slotPath = (slot: string, locale = "en-US") =>
  `/v1/templates/${template}/slots/${slot}/${locale}`;

const schema = {
  type: "object",
  properties: {
    firstName: { type: "string" },
    bookingId: { type: "string" },
    tier: { type: "string" },
    currency: { type: "string" },
    discount: { type: "object", properties: { code: { type: "string" } } },
    nights: {
      type: "array",
      items: {
        type: "object",
        properties: {
          date: { type: "string" },
          room: { type: "string" },
          extras: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
};
const sample = {
  firstName: "Ada",
  bookingId: "B-1042",
  tier: "gold",
  currency: "EUR",
  discount: { code: "SPRING" },
  nights: [
    { date: "May 1", room: "101", extras: ["Breakfast", "Parking"] },
    { date: "May 2", room: "101", extras: [] },
    { date: "May 3", room: "204", extras: ["Late checkout"] },
  ],
};

/** A repeat over `variable` holding `children`. */
function repeat(id: string, variable: string, children: unknown[], props: object = {}) {
  return { id, type: "repeat", variable, children, ...props };
}

/** The response, which must have succeeded: a failure throws with its body, to show why. */
async function ok(response: Promise<Response>): Promise<Response> {
  const settled = await response;
  if (settled.status >= 300) throw new Error(`${settled.status}: ${await settled.text()}`);
  return settled;
}

/** Writes the drafts: `[path, body]` pairs, each a PUT that must succeed. */
async function write(workspace: WorkspaceSession, drafts: [string, unknown][]): Promise<void> {
  for (const [path, body] of drafts) await ok(workspace.put(path, body));
}

/** A design of one text Element. */
function textDesign(id: string) {
  return { design: { version: 1, elements: [{ id, type: "text" }] } };
}

/** A text Element. */
function text(id: string) {
  return { id, type: "text" };
}

/** An empty section Element with this background image. */
function hero(id: string, backgroundImage: string) {
  return { id, type: "section", style: { backgroundImage }, children: [] };
}

/** A button Element to `https://stayline.example`. */
function button(id: string, style?: object) {
  return { id, type: "button", url: "https://stayline.example", ...(style && { style }) };
}

describe("designed bodies", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /** A Workspace with the classic Layout and one Template with its classic subject and body. */
  async function platform(): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Stayline", classic);
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(workspace.put(slotPath("preheader"), { value: "See you soon" }));
    await ok(workspace.put(slotPath("body"), { value: "<p>Classic body</p>" }));
    return workspace;
  }

  /** The Workspace's design is `elements`; `slots` are its Element Slots' en-US values. */
  async function designed(elements: unknown[], slots: Record<string, string> = {}) {
    const workspace = await platform();
    await write(workspace, [
      [designPath, { design: { version: 1, elements } }],
      ...Object.entries(slots).map(([slot, value]): [string, unknown] => [
        slotPath(slot),
        { value },
      ]),
    ]);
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

  describe("compiling", () => {
    test("a designed Template sends its Elements in the place of the body Slot, inside the Layout", async () => {
      const workspace = await platform();
      await write(workspace, [
        [
          designPath,
          {
            design: {
              version: 1,
              elements: [
                { id: "el_hi", type: "text" },
                { id: "el_cta", type: "button", url: "https://stayline.example/b/{{ bookingId }}" },
              ],
            },
          },
        ],
        [slotPath("el_hi.text"), { value: "<p>Hi {{ firstName }}</p>" }],
        [slotPath("el_cta.label"), { value: "See booking" }],
      ]);

      const published = await workspace.owner.post("/v1/publish");
      expect(published.status).toBe(201);

      const email = await render(workspace);
      expect(email.html).toContain("<p>Hi Ada</p>");
      expect(email.html).toContain('href="https://stayline.example/b/B-1042"');
      expect(email.html).toContain("See booking");
      expect(email.html).not.toContain("Classic body");
    });

    test("style props the Element leaves out take the Theme's values, and its own win", async () => {
      const workspace = await platform();
      await write(workspace, [
        ["/v1/theme/primaryColor", { value: "#0a7d5c" }],
        ["/v1/theme/textColor", { value: "#222222" }],
        [
          designPath,
          {
            design: {
              version: 1,
              elements: [
                { id: "el_hi", type: "text" },
                button("el_plain"),
                button("el_own", {
                  buttonColor: "#ff0000",
                  textColor: "#000000",
                  borderRadius: 12,
                }),
              ],
            },
          },
        ],
        [slotPath("el_hi.text"), { value: "Hello" }],
        [slotPath("el_plain.label"), { value: "Plain" }],
        [slotPath("el_own.label"), { value: "Own" }],
      ]);
      await ok(workspace.owner.post("/v1/publish"));

      const { html } = await render(workspace);
      expect(html).toMatch(/color:#222222;[^>]*>Hello</);
      expect(html).toMatch(/background:#0a7d5c;color:#ffffff;[^>]*>\s*Plain/);
      expect(html).toMatch(/background:#ff0000;color:#000000;[^>]*border-radius:12px;[^>]*>\s*Own/);
    });

    test("a columns Element splits the Layout's section: header above, columns side by side, the rest below", async () => {
      const workspace = await platform();
      await write(workspace, [
        ["/v1/theme/logoUrl", { value: "https://cdn.stayline.example/logo.png" }],
        [
          designPath,
          {
            design: {
              version: 1,
              elements: [
                { id: "el_hi", type: "text" },
                {
                  id: "el_row",
                  type: "columns",
                  children: [[{ id: "el_left", type: "text" }], [{ id: "el_right", type: "text" }]],
                },
                { id: "el_bye", type: "text" },
              ],
            },
          },
        ],
        [slotPath("el_hi.text"), { value: "Top" }],
        [slotPath("el_left.text"), { value: "Left" }],
        [slotPath("el_right.text"), { value: "Right" }],
        [slotPath("el_bye.text"), { value: "Bottom" }],
      ]);
      await ok(workspace.owner.post("/v1/publish"));

      const { html } = await render(workspace);
      const order = ["logo.png", "Top", "Left", "Right", "Bottom"].map((shown) =>
        html.indexOf(shown),
      );
      expect(order.every((at) => at > 0)).toBe(true);
      expect(order).toEqual(order.toSorted((a, b) => a - b));
      // Two half-width columns, which stack on narrow screens.
      expect(html.split("mj-column-per-50").length - 1).toBeGreaterThanOrEqual(2);
      // The Layout's top border stays on the first piece only.
      expect(html.split("border-top:4px solid").length - 1).toBe(1);
    });

    test("columns take their own widths and vertical alignment, and stack on phones unless kept side by side", async () => {
      const workspace = await designed(
        [
          {
            id: "el_row",
            type: "columns",
            widths: [25, 50, 25],
            style: { verticalAlign: "middle", padding: "0px 8px" },
            children: [[text("el_a")], [text("el_b")], [text("el_c")]],
          },
          {
            id: "el_icons",
            type: "columns",
            keepSideBySide: true,
            children: [[text("el_1")], [text("el_2")], [text("el_3")], [text("el_4")]],
          },
        ],
        {
          "el_a.text": "Left",
          "el_b.text": "Middle",
          "el_c.text": "Right",
          "el_1.text": "One",
          "el_2.text": "Two",
          "el_3.text": "Three",
          "el_4.text": "Four",
        },
      );
      await ok(workspace.owner.post("/v1/publish"));

      const { html } = await render(workspace);
      // Widths in the media query, so they apply above phone width and stack below it.
      expect(html).toContain(".mj-column-per-25 { width:25% !important; max-width: 25%; }");
      expect(html).toContain(".mj-column-per-50 { width:50% !important; max-width: 50%; }");
      expect(html).toMatch(
        /class="mj-column-per-25 mj-outlook-group-fix" style="[^"]*vertical-align:middle;width:100%;"[\s\S]*Left[\s\S]*mj-column-per-50[\s\S]*Middle[\s\S]*mj-column-per-25[\s\S]*Right/,
      );
      // Outlook gets each column's width in pixels, and the gap from each column's padding.
      expect(html).toContain('style="vertical-align:middle;width:150px;"');
      expect(html).toContain('style="vertical-align:middle;width:300px;"');
      expect(html).toMatch(/padding:0px 8px;[\s\S]*Middle/);
      // Kept side by side: a row of four quarter-width columns, inline, so phones keep them.
      expect(html).toMatch(
        /class="mj-column-per-25 mj-outlook-group-fix" style="[^"]*display:inline-block;vertical-align:top;width:25%;"[\s\S]*One/,
      );
      expect(html.split("mj-column-per-25 mj-outlook-group-fix").length - 1).toBe(6);
    });

    test("an outline button: transparent, bordered, full width, its own type and inner padding, as a pill", async () => {
      const workspace = await designed(
        [
          button("el_outline", {
            buttonColor: "transparent",
            textColor: "#0a7d5c",
            borderColor: "#0a7d5c",
            borderWidth: 2,
            borderRadius: 100,
            fullWidth: true,
            fontSize: 18,
            fontWeight: 600,
            letterSpacing: 0.5,
            innerPadding: "14px 32px",
          }),
          {
            id: "el_tinted",
            type: "text",
            style: { color: "#11223380", backgroundColor: "#ffffff00" },
          },
          {
            id: "el_line",
            type: "divider",
            style: { lineStyle: "dashed", thickness: 2, color: "#cccccc" },
          },
          { id: "el_dots", type: "divider", style: { lineStyle: "dotted" } },
        ],
        { "el_outline.label": "Manage booking", "el_tinted.text": "Faded" },
      );
      await ok(workspace.owner.post("/v1/publish"));

      const { html } = await render(workspace);
      expect(html).toContain(
        'bgcolor="transparent" role="presentation" style="border:2px solid #0a7d5c;border-radius:100px;cursor:auto;mso-padding-alt:14px 32px;background:transparent;"',
      );
      expect(html).toMatch(
        /background:transparent;color:#0a7d5c;[^"]*font-size:18px;font-weight:600;[^"]*letter-spacing:0.5px;[^"]*padding:14px 32px;[^>]*>\s*Manage booking/,
      );
      expect(html).toContain("border-collapse:separate;width:100%;line-height:100%;");
      // Colours with transparency reach MJML as rgba(), which it takes and mail apps read.
      expect(html).toMatch(/color:rgba\(17,34,51,0.502\);[^>]*>Faded</);
      expect(html).toContain("background:rgba(255,255,255,0)");
      expect(html).toContain("border-top:dashed 2px #cccccc;");
      expect(html).toMatch(/border-top:dotted 1px #[0-9a-f]{6};/);
    });

    test("a social row links each icon where it says, at its size and colour, with the network's name as its alt text", async () => {
      const workspace = await designed([
        {
          id: "el_social",
          type: "social",
          items: [
            { network: "facebook", href: "https://facebook.com/stayline" },
            { network: "x", href: "https://x.com/stayline" },
            { network: "tiktok", href: "https://tiktok.com/@stayline" },
            {
              network: "custom",
              href: "https://stayline.example/b/{{ bookingId }}",
              src: "https://cdn.stayline.example/app.png",
              alt: "Our app",
            },
          ],
          style: { iconSize: 32, align: "left", iconPadding: 6, iconColor: "#111111" },
        },
      ]);
      await ok(workspace.owner.post("/v1/publish"));

      const { html } = await render(workspace);
      const icons = "https://www.mailjet.com/images/theme/v1/icons/ico-social/";
      // Each link goes to the profile as written, not to a "share this" page.
      for (const [href, alt, src] of [
        ["https://facebook.com/stayline", "Facebook", `${icons}facebook.png`],
        ["https://x.com/stayline", "X", `${icons}twitter-x.png`],
        ["https://tiktok.com/@stayline", "TikTok", `${icons}tiktok.png`],
        ["https://stayline.example/b/B-1042", "Our app", "https://cdn.stayline.example/app.png"],
      ]) {
        expect(html).toMatch(
          new RegExp(
            `<a\\s+href="${href}"[^>]*>\\s*<img\\s+alt="${alt}" src="${src}"[^>]*width="32"`,
          ),
        );
      }
      expect(html).not.toContain("sharer");
      expect(html.split("background:#111111;border-radius:3px;width:32px;").length - 1).toBe(4);
      expect(html).toContain('<td style="padding:6px;vertical-align:middle;">');
      expect(html).toMatch(/align="left"[^>]*>\s*<!--\[if mso \| IE\]><table align="left"/);
    });

    test("a network's icon with a picture of its own sits on nothing, as a custom icon does", async () => {
      const workspace = await designed([
        {
          id: "el_social",
          type: "social",
          items: [
            {
              network: "facebook",
              href: "https://facebook.com/stayline",
              src: "https://cdn.stayline.example/fb-orange.png",
            },
            { network: "instagram", href: "https://instagram.com/stayline" },
          ],
        },
      ]);
      await ok(workspace.owner.post("/v1/publish"));

      const { html } = await render(workspace);
      expect(html).toMatch(
        /<img\s+alt="Facebook" src="https:\/\/cdn\.stayline\.example\/fb-orange\.png"/,
      );
      // Facebook's blue isn't behind the picture; Instagram, with MJML's own icon, keeps its colour.
      expect(html).not.toMatch(/background:#3b5998/i);
      expect(html).toMatch(/background:#3f729b/i);
    });

    test("a section with a background image is a band of its own: the image behind its Elements, the colour while it loads, rounded, bordered and padded", async () => {
      const workspace = await designed(
        [
          text("el_intro"),
          {
            id: "el_hero",
            type: "section",
            style: {
              backgroundImage: "https://cdn.stayline.example/buildings/{{ bookingId }}.jpg",
              backgroundColor: "#1f2937",
              backgroundPosition: "top",
              borderRadius: 16,
              borderColor: "#e5e7eb",
              borderWidth: 2,
              padding: "48px 24px",
            },
            children: [text("el_name"), button("el_cta")],
          },
          text("el_outro"),
        ],
        {
          "el_intro.text": "Intro",
          "el_name.text": "The Harbour Building",
          "el_cta.label": "Visit",
          "el_outro.text": "Outro",
        },
      );
      await ok(workspace.owner.post("/v1/publish"));

      const { html } = await render(workspace);
      const image = "https://cdn.stayline.example/buildings/B-1042.jpg";
      // In CSS for most mail apps, the table's background attribute, and VML for Outlook.
      expect(html).toContain(`background:#1f2937 url('${image}') center top / cover no-repeat`);
      expect(html).toContain(`background="${image}"`);
      expect(html).toMatch(
        new RegExp(`<v:fill[^>]*src="${image.replaceAll(".", "\\.")}"[^>]*color="#1f2937"`),
      );
      expect(html).toContain("border-radius:16px;overflow:hidden");
      expect(html).toMatch(/border:2px solid #e5e7eb;[^"]*padding:48px 24px/);
      expect(html).toMatch(/Intro[\s\S]*The Harbour Building[\s\S]*Visit[\s\S]*Outro/);
      // The Layout's top border stays on the first piece of its section only.
      expect(html.split("border-top:4px solid").length - 1).toBe(1);
    });

    test("a section without an image is a tinted, rounded box inside the Layout's section", async () => {
      const workspace = await designed(
        [
          {
            id: "el_info",
            type: "section",
            style: { backgroundColor: "#f5efe6", borderRadius: 12, padding: "16px" },
            children: [text("el_hours"), text("el_phone")],
          },
        ],
        { "el_hours.text": "Office hours 9-5", "el_phone.text": "Call 555 0100" },
      );
      await ok(workspace.owner.post("/v1/publish"));

      const { html } = await render(workspace);
      expect(html).toMatch(
        /background-color:#f5efe6;border-radius:12px;[^"]*padding:16px;[^>]*>[\s\S]*Office hours 9-5[\s\S]*Call 555 0100/,
      );
      // The Layout's section around it keeps its white background and square corners.
      expect(html).not.toContain("url(");
      expect(html.split("background-color:#ffffff").length - 1).toBeGreaterThanOrEqual(1);
    });

    test("a bare 0 in padding compiles as 0px, on Elements, a button's inner padding and a section", async () => {
      const workspace = await designed(
        [
          { id: "el_t", type: "text", style: { padding: "0 21px" } },
          button("el_b", { innerPadding: "13px 0" }),
          {
            id: "el_box",
            type: "section",
            style: { backgroundColor: "#f5efe6", padding: "0 0 17px 0" },
            children: [text("el_in")],
          },
        ],
        { "el_t.text": "Tight", "el_b.label": "Go", "el_in.text": "Inside" },
      );
      await ok(workspace.owner.post("/v1/publish"));

      const { html } = await render(workspace);
      expect(html).toMatch(/padding:0px 21px;[^>]*>[\s\S]*?Tight/);
      expect(html).toContain("padding:13px 0px");
      expect(html).toMatch(/background-color:#f5efe6;[^"]*padding:0px 0px 17px 0px/);
    });

    test("a section's margin insets its background image from the Layout's card, which shows around it", async () => {
      const workspace = await platform();
      await write(workspace, [
        [
          "/v1/layout",
          {
            mjml: '<mjml><mj-body background-color="#e8e1d8"><mj-section background-color="#f5eee6" padding="20px 30px" border-radius="12px"><mj-column><mj-text>{{ slot.body }}</mj-text></mj-column></mj-section></mj-body></mjml>',
          },
        ],
        [
          designPath,
          {
            design: {
              version: 1,
              elements: [
                text("el_intro"),
                {
                  id: "el_hero",
                  type: "section",
                  style: {
                    backgroundImage: "https://cdn.stayline.example/hero.jpg",
                    backgroundColor: "#1f2937",
                    borderRadius: 16,
                    margin: 20,
                    padding: "48px 24px",
                  },
                  children: [text("el_name")],
                },
                {
                  id: "el_box",
                  type: "section",
                  style: { backgroundColor: "#ffffff", margin: 0 },
                  children: [text("el_hours")],
                },
              ],
            },
          },
        ],
        [slotPath("el_intro.text"), { value: "Intro" }],
        [slotPath("el_name.text"), { value: "The Harbour Building" }],
        [slotPath("el_hours.text"), { value: "Office hours" }],
      ]);
      await ok(workspace.owner.post("/v1/publish"));

      const { html } = await render(workspace);
      const image = "https://cdn.stayline.example/hero.jpg";
      // The card's colour around the hero, 20px each side: a wrapper with the Layout section's
      // look, and the image on a section inside it, 600 - 2 × 20 px wide (in VML for Outlook too).
      expect(html).toMatch(
        /background-color:#f5eee6;width:100%;"\s*>\s*<tbody>\s*<tr>\s*<td\s+style="[^"]*padding-left:20px;padding-right:20px;/,
      );
      expect(html).toContain(`background:#1f2937 url('${image}') center center / cover no-repeat`);
      expect(html).toMatch(
        /<v:rect style="width:560px;"[^>]*><v:fill[^>]*src="https:\/\/cdn\.stayline\.example\/hero\.jpg"/,
      );
      expect(html).toMatch(/max-width:560px;border-radius:16px;overflow:hidden/);
      expect(html).toMatch(/Intro[\s\S]*The Harbour Building[\s\S]*Office hours/);
      // Without an image, the margin is the section's side padding: 0 puts the box at the card's
      // edges, under the Layout section's bottom padding.
      expect(html).toMatch(
        /padding:20px 30px;padding-left:0px;padding-right:0px;padding-top:0px;[^"]*"[\s\S]*?Office hours/,
      );
    });

    test("a section with a margin and a background image can't go in a Layout whose body is in an mj-wrapper", async () => {
      const workspace = await platform();
      await write(workspace, [
        [
          "/v1/layout",
          {
            mjml: '<mjml><mj-body><mj-wrapper background-color="#f5eee6" padding="20px"><mj-section><mj-column><mj-text>{{ slot.body }}</mj-text></mj-column></mj-section></mj-wrapper></mj-body></mjml>',
          },
        ],
        [
          designPath,
          {
            design: {
              version: 1,
              elements: [
                {
                  id: "el_hero",
                  type: "section",
                  style: { backgroundImage: "https://cdn.stayline.example/hero.jpg", margin: 20 },
                  children: [],
                },
              ],
            },
          },
        ],
      ]);

      const response = await workspace.owner.post("/v1/publish");
      expect(response.status).toBe(422);
      const body = (await response.json()) as {
        error: { checks: { check: string; message: string }[] };
      };
      expect(body.error.checks).toContainEqual(
        expect.objectContaining({ check: "design", message: expect.stringMatching(/mj-wrapper/) }),
      );
    });

    test("text's typography wins over the Layout's and the Theme's, and an image's corners are rounded", async () => {
      const workspace = await platform();
      await write(workspace, [
        ["/v1/theme/fontFamily", { value: "Georgia, serif" }],
        [
          designPath,
          {
            design: {
              version: 1,
              elements: [
                {
                  id: "el_title",
                  type: "text",
                  style: {
                    fontSize: 34,
                    fontWeight: 600,
                    lineHeight: 42,
                    letterSpacing: -0.5,
                    fontFamily: `"SF Pro Display", 'Helvetica Neue', Arial, sans-serif`,
                  },
                },
                text("el_plain"),
                {
                  id: "el_photo",
                  type: "image",
                  src: "https://cdn.stayline.example/lobby.jpg",
                  style: { borderRadius: 14 },
                },
              ],
            },
          },
        ],
        [slotPath("el_title.text"), { value: "Welcome home" }],
        [slotPath("el_plain.text"), { value: "Plain text" }],
        [slotPath("el_photo.alt"), { value: "The lobby" }],
      ]);
      await ok(workspace.owner.post("/v1/publish"));

      const { html } = await render(workspace);
      // The double quotes stay in the style attribute as &quot;, which the CSS reads as quotes.
      expect(html).toContain(
        `font-family:&quot;SF Pro Display&quot;, 'Helvetica Neue', Arial, sans-serif;font-size:34px;font-weight:600;letter-spacing:-0.5px;line-height:42px;`,
      );
      expect(html).toMatch(/>Welcome home</);
      // Text that sets none keeps the Layout's (16px, 24px) and the Theme's font.
      expect(html).toMatch(
        /font-family:Georgia, serif;font-size:16px;line-height:24px;[^>]*>Plain text</,
      );
      expect(html).toMatch(/<img\s+alt="The lobby"[^>]*style="[^"]*border-radius:14px;/);
    });

    test("a conditional can hold a section, and shows it only when it holds", async () => {
      const workspace = await designed(
        [
          {
            id: "el_if",
            type: "conditional",
            condition: { variable: "tier", equals: "gold" },
            children: [
              {
                id: "el_gold",
                type: "section",
                style: { backgroundColor: "#fef3c7", borderRadius: 8 },
                children: [text("el_perk")],
              },
            ],
          },
          text("el_b"),
        ],
        { "el_perk.text": "Gold perks", "el_b.text": "Bottom" },
      );
      await ok(workspace.owner.post("/v1/publish"));

      const gold = await render(workspace);
      expect(gold.html).toMatch(
        /background-color:#fef3c7;border-radius:8px;[\s\S]*Gold perks[\s\S]*Bottom/,
      );
      const silver = await render(workspace, { data: { ...sample, tier: "silver" } });
      expect(silver.html).not.toContain("Gold perks");
      expect(silver.html).not.toContain("#fef3c7");
      expect(silver.html.split("border-top:4px solid").length - 1).toBe(1);
    });

    test("text Elements take the attributes of the Layout's body <mj-text> they leave out", async () => {
      const workspace = await platform();
      await write(workspace, [
        [
          "/v1/layout",
          {
            mjml: '<mjml><mj-body><mj-section><mj-column><mj-text padding="41px 43px" align="center" container-background-color="#abcdef">{{ slot.body }}</mj-text></mj-column></mj-section></mj-body></mjml>',
          },
        ],
        [
          designPath,
          {
            design: {
              version: 1,
              elements: [
                { id: "el_a", type: "text" },
                { id: "el_b", type: "text", style: { padding: "7px" } },
              ],
            },
          },
        ],
        [slotPath("el_a.text"), { value: "First" }],
        [slotPath("el_b.text"), { value: "Second" }],
      ]);
      await ok(workspace.owner.post("/v1/publish"));

      const { html } = await render(workspace);
      expect(html).toContain("padding:41px 43px");
      expect(html.split("#abcdef").length - 1).toBeGreaterThanOrEqual(2);
      expect(html.split("text-align:center").length - 1).toBeGreaterThanOrEqual(2);
      expect(html).toContain("padding:7px");
    });

    test("a section split by columns keeps one outline: border and rounded corners only on its outer edges", async () => {
      const workspace = await platform();
      await write(workspace, [
        [
          "/v1/layout",
          {
            mjml: '<mjml><mj-body><mj-section border="3px solid #123456" border-radius="9px" padding="20px 30px"><mj-column><mj-text>{{ slot.body }}</mj-text></mj-column></mj-section></mj-body></mjml>',
          },
        ],
        [
          designPath,
          {
            design: {
              version: 1,
              elements: [
                text("el_a"),
                { id: "el_row", type: "columns", children: [[text("el_l")], [text("el_r")]] },
                text("el_b"),
              ],
            },
          },
        ],
        ...["el_a", "el_l", "el_r", "el_b"].map((id): [string, unknown] => [
          slotPath(`${id}.text`),
          { value: id },
        ]),
      ]);
      await ok(workspace.owner.post("/v1/publish"));

      const { html } = await render(workspace);
      expect(html).not.toMatch(/border:3px solid #123456/);
      expect(html).toMatch(/border-top:3px solid #123456/);
      expect(html).toMatch(/border-bottom:3px solid #123456/);
      expect(html).not.toMatch(/border-radius:9px[;"]/);
      expect(html).toContain("border-radius:9px 9px 0 0");
      expect(html).toContain("border-radius:0 0 9px 9px");
    });

    test("a conditional holding columns at the start of the body keeps the Layout's top edge when it's false", async () => {
      const workspace = await designed(
        [
          {
            id: "el_if",
            type: "conditional",
            condition: { variable: "tier", equals: "silver" },
            children: [
              { id: "el_row", type: "columns", children: [[text("el_l")], [text("el_r")]] },
            ],
          },
          text("el_b"),
        ],
        { "el_l.text": "Left", "el_r.text": "Right", "el_b.text": "Bottom" },
      );
      await ok(workspace.owner.post("/v1/publish"));

      const gold = await render(workspace);
      expect(gold.html).not.toContain("Left");
      expect(gold.html.split("border-top:4px solid").length - 1).toBe(1);
      const silver = await render(workspace, { data: { ...sample, tier: "silver" } });
      expect(silver.html).toMatch(/Left[\s\S]*Bottom/);
      expect(silver.html.split("border-top:4px solid").length - 1).toBe(1);
    });

    test("a conditional shows its Elements only when its variable is set, or equals its value", async () => {
      const workspace = await platform();
      await write(workspace, [
        [
          designPath,
          {
            design: {
              version: 1,
              elements: [
                {
                  id: "el_ifcode",
                  type: "conditional",
                  condition: { variable: "discount.code" },
                  children: [{ id: "el_code", type: "text" }],
                },
                {
                  id: "el_ifgold",
                  type: "conditional",
                  condition: { variable: "tier", equals: "gold" },
                  children: [
                    {
                      id: "el_gold",
                      type: "columns",
                      children: [[{ id: "el_perk", type: "text" }], []],
                    },
                  ],
                },
              ],
            },
          },
        ],
        [slotPath("el_code.text"), { value: "Use {{ discount.code }}" }],
        [slotPath("el_perk.text"), { value: "Gold perk" }],
      ]);
      await ok(workspace.owner.post("/v1/publish"));

      expect((await render(workspace)).html).toMatch(/Use SPRING[\s\S]*Gold perk/);
      const plain = await render(workspace, {
        data: { ...sample, tier: "silver", discount: { code: "" } },
      });
      expect(plain.html).not.toContain("Use ");
      expect(plain.html).not.toContain("Gold perk");
      const { html } = await render(workspace, { data: { firstName: "Ada", bookingId: "B-1" } });
      expect(html).not.toContain("Use ");
      expect(html).not.toContain("Gold perk");
    });

    test("a repeat shows its Elements once for each item of a list, reading the item's fields", async () => {
      const workspace = await designed(
        [
          text("el_top"),
          repeat("el_nights", "nights", [
            text("el_night"),
            {
              id: "el_room",
              type: "button",
              url: "https://stayline.example/rooms/{{ item.room }}",
            },
            repeat("el_extras", "item.extras", [text("el_extra")], { as: "extra" }),
          ]),
          text("el_end"),
        ],
        {
          "el_top.text": "Your stay",
          "el_night.text": "NIGHT {{ forloop.index }}: {{ item.date }}",
          "el_room.label": "Room {{ item.room }}",
          "el_extra.text": "EXTRA {{ extra }}",
          "el_end.text": "See you soon",
        },
      );
      await ok(workspace.owner.post("/v1/publish"));

      const { html } = await render(workspace);
      const shown = [...html.matchAll(/(NIGHT \d: May \d|EXTRA [A-Za-z ]+?)</g)].map((m) => m[1]);
      expect(shown).toEqual([
        "NIGHT 1: May 1",
        "EXTRA Breakfast",
        "EXTRA Parking",
        "NIGHT 2: May 2",
        "NIGHT 3: May 3",
        "EXTRA Late checkout",
      ]);
      expect(html.split('href="https://stayline.example/rooms/101"').length - 1).toBe(2);
      expect(html).toContain('href="https://stayline.example/rooms/204"');
      expect(html).toMatch(/Your stay[\s\S]*NIGHT 1[\s\S]*See you soon/);

      // A limit shows the first items only; an empty or missing list shows none.
      const none = await render(workspace, { data: { ...sample, nights: [] } });
      expect(none.html).not.toContain("NIGHT");
      expect(none.html).toContain("See you soon");
      const { nights: _nights, ...without } = sample;
      expect((await render(workspace, { data: without })).html).not.toContain("NIGHT");
    });

    test("a repeat's limit caps the items it shows, and a repeat can hold columns, a row each", async () => {
      const workspace = await designed(
        [
          repeat(
            "el_nights",
            "nights",
            [
              {
                id: "el_row",
                type: "columns",
                widths: [33, 67],
                children: [[text("el_date")], [text("el_room")]],
              },
            ],
            { as: "night", limit: 2 },
          ),
        ],
        { "el_date.text": "DATE {{ night.date }}", "el_room.text": "ROOM {{ night.room }}" },
      );
      await ok(workspace.owner.post("/v1/publish"));

      const { html } = await render(workspace);
      expect([...html.matchAll(/(DATE|ROOM) [^<]+/g)].map((m) => m[0])).toEqual([
        "DATE May 1",
        "ROOM 101",
        "DATE May 2",
        "ROOM 101",
      ]);
      // Each item is a section of its own, so its columns sit side by side.
      expect(html.split("mj-column-per-67 mj-outlook-group-fix").length - 1).toBe(2);
      expect(html.split("border-top:4px solid").length - 1).toBe(1);
    });

    test("a design with a dozen Elements and conditionals sends each Element's own text, URL and condition", async () => {
      const workspace = await platform();
      const elements = [];
      const drafts: [string, unknown][] = [];
      for (let i = 0; i < 12; i++) {
        elements.push({ id: `el_t${i}`, type: "text" });
        drafts.push([slotPath(`el_t${i}.text`), { value: `TEXT${i}END` }]);
        elements.push({ id: `el_b${i}`, type: "button", url: `https://stayline.example/b${i}` });
        drafts.push([slotPath(`el_b${i}.label`), { value: `LABEL${i}END` }]);
      }
      for (let i = 0; i < 7; i++) {
        elements.push({
          id: `el_c${i}`,
          type: "conditional",
          condition: { variable: i % 2 === 0 ? "tier" : "currency" },
          children: [{ id: `el_ct${i}`, type: "text" }],
        });
        drafts.push([slotPath(`el_ct${i}.text`), { value: `SHOWN${i}END` }]);
      }
      await write(workspace, [[designPath, { design: { version: 1, elements } }], ...drafts]);

      expect((await workspace.owner.post("/v1/publish")).status).toBe(201);

      const { html } = await render(workspace);
      const shown = (pattern: RegExp) => [...html.matchAll(pattern)].map((match) => match[0]);
      expect(shown(/(TEXT|LABEL|SHOWN)\d+END/g)).toEqual([
        ...Array.from({ length: 12 }, (_, i) => [`TEXT${i}END`, `LABEL${i}END`]).flat(),
        ...Array.from({ length: 7 }, (_, i) => `SHOWN${i}END`),
      ]);
      expect(shown(/https:\/\/stayline\.example\/b\d+/g)).toEqual(
        Array.from({ length: 12 }, (_, i) => `https://stayline.example/b${i}`),
      );
    });

    test("Element Slots resolve per locale like any Slot", async () => {
      const workspace = await platform();
      await write(workspace, [
        [designPath, { design: { version: 1, elements: [{ id: "el_hi", type: "text" }] } }],
        [slotPath("el_hi.text"), { value: "Hello {{ firstName }}" }],
        [slotPath("el_hi.text", "fr"), { value: "Bonjour {{ firstName }}" }],
      ]);
      await ok(workspace.owner.post("/v1/publish"));

      expect((await render(workspace, { locale: "fr-CA" })).html).toContain("Bonjour Ada");
      expect((await render(workspace, { locale: "de" })).html).toContain("Hello Ada");
    });
  });

  describe("publishing", () => {
    test("a preview compiles the drafts' design, unpublished, with its checks", async () => {
      const workspace = await platform();
      await write(workspace, [
        [designPath, textDesign("el_own")],
        [slotPath("el_own.text"), { value: "Hi {{ firstName }}" }],
      ]);

      const preview = await ok(workspace.post("/v1/preview", { template }));
      const { html } = (await preview.json()) as { html: string };
      expect(html).toContain("Hi Ada");
      expect(html).not.toContain("Classic body");

      await ok(workspace.put(slotPath("el_own.text"), { value: "{{ nickname }}" }));
      const refused = await workspace.post("/v1/preview", { template });
      expect(refused.status).toBe(422);
      expect(await refused.json()).toMatchObject({
        error: {
          code: "checks_failed",
          checks: expect.arrayContaining([expect.objectContaining({ check: "variables" })]),
        },
      });
    });
  });

  describe("checks", () => {
    type Check = { check: string; level: string; message: string };

    /** A publish that must be refused: its error code and the error checks. */
    async function refused(workspace: WorkspaceSession) {
      const response = await workspace.owner.post("/v1/publish");
      expect(response.status).toBe(422);
      const { error } = (await response.json()) as { error: { code: string; checks: Check[] } };
      return {
        code: error.code,
        errors: error.checks
          .filter((check) => check.level === "error")
          .map(({ check, message }) => ({ check, message })),
      };
    }

    test("an image Element without alt text blocks the publish, in any locale", async () => {
      const image = { id: "el_room", type: "image", src: "https://cdn.stayline.example/room.jpg" };
      const workspace = await designed([image]);

      expect(await refused(workspace)).toEqual({
        code: "checks_failed",
        errors: [
          {
            check: "alt_text",
            message: `${template} (en-US): an image (Element "el_room") has no description: write what it shows in the designer, or its "el_room.alt" Slot`,
          },
        ],
      });

      await ok(workspace.put(slotPath("el_room.alt"), { value: "Our sea-view room" }));
      await ok(workspace.put(slotPath("el_room.alt", "fr"), { value: " " }));
      expect((await refused(workspace)).errors).toEqual([
        {
          check: "alt_text",
          message: `${template} (fr): an image (Element "el_room") has no description: write what it shows in the designer, or its "el_room.alt" Slot`,
        },
      ]);

      await ok(workspace.put(slotPath("el_room.alt", "fr"), { value: "Notre chambre" }));
      await ok(workspace.owner.post("/v1/publish"));
      expect((await render(workspace)).html).toContain('alt="Our sea-view room"');
    });

    test("an image Element with no picture yet is one problem, an empty Image block, and a test send leaves it out", async () => {
      const workspace = await designed(
        [
          { id: "el_note", type: "text" },
          { id: "el_new", type: "image", src: "https://" },
          { id: "el_blank", type: "image", src: " " },
        ],
        { "el_note.text": "<p>See you soon</p>", "el_blank.alt": "A room" },
      );

      expect(await refused(workspace)).toEqual({
        code: "checks_failed",
        errors: ["el_new", "el_blank"].map((id) => ({
          check: "urls",
          message: `${template}: an Image block (Element "${id}") is empty: add an image or delete it`,
        })),
      });

      const preview = await ok(workspace.post("/v1/preview", { template, unfinished: true }));
      const { html, checks } = (await preview.json()) as {
        html: string;
        checks: { level: string; element?: string }[];
      };
      expect(html).toContain("See you soon");
      expect(html).not.toMatch(/<img[^>]*src="(https:\/\/)?"/);
      expect(
        checks.filter((check) => check.level === "error").map((check) => check.element),
      ).toEqual(["el_new", "el_blank"]);
    });

    test("a button or link without a URL blocks the publish", async () => {
      const workspace = await designed(
        [
          { id: "el_cta", type: "button", url: " " },
          { id: "el_note", type: "text" },
        ],
        { "el_cta.label": "Book", "el_note.text": 'See <a title="x">our terms</a>' },
      );

      expect((await refused(workspace)).errors).toEqual([
        {
          check: "urls",
          message: `${template}'s Body design: a button (Element "el_cta") goes nowhere: give it an address`,
        },
        {
          check: "urls",
          message: `${template} (en-US): a link in Element "el_note" goes nowhere: give it an address`,
        },
      ]);
    });

    test("a design reading a variable its schema doesn't declare blocks the publish", async () => {
      const workspace = await designed(
        [
          { id: "el_cta", type: "button", url: "https://stayline.example/{{ booking.id }}" },
          {
            id: "el_if",
            type: "conditional",
            condition: { variable: "guest.vip" },
            children: [{ id: "el_hi", type: "text" }],
          },
        ],
        { "el_cta.label": "Book", "el_hi.text": "Hi {{ nickname }}" },
      );

      const { errors } = await refused(workspace);
      expect(errors.filter((check) => check.check === "variables")).toEqual([
        {
          check: "variables",
          message: `${template}'s Body design: Element "el_if" tests guest.vip, which its schema doesn't declare`,
        },
        {
          check: "variables",
          message: `${template}'s Body design: Element "el_cta" uses booking.id, which its schema doesn't declare`,
        },
        {
          check: "variables",
          message: `Slot "el_hi.text" (en-US) of ${template} uses nickname, which its schema doesn't declare`,
        },
      ]);
    });

    test("a repeat goes over a list its schema declares; inside it the item's fields are declared, outside they aren't", async () => {
      const workspace = await designed(
        [
          repeat("el_name", "firstName", []),
          repeat("el_missing", "orders", []),
          repeat("el_nights", "nights", [
            {
              id: "el_link",
              type: "button",
              url: "https://stayline.example/{{ item.room }}/{{ item.floor }}",
            },
          ]),
          repeat("el_word", "nights", [], { as: "forloop" }),
          { id: "el_out", type: "button", url: "https://stayline.example/{{ item.room }}" },
        ],
        { "el_link.label": "Room", "el_out.label": "Out" },
      );

      const { errors } = await refused(workspace);
      expect(errors.filter((check) => check.check !== "render")).toEqual([
        {
          check: "variables",
          message: `${template}'s Body design: Element "el_name" repeats for each item of firstName, which its schema declares as a string, not a list`,
        },
        {
          check: "variables",
          message: `${template}'s Body design: Element "el_missing" repeats for each item of orders, which its schema doesn't declare`,
        },
        {
          check: "design",
          message: `${template}'s Body design: Element "el_word" names its item "forloop", which Liquid uses: name it another way, like item`,
        },
        {
          check: "variables",
          message: `${template}'s Body design: Element "el_link" uses item.floor, which its schema doesn't declare`,
        },
        {
          check: "variables",
          message: `${template}'s Body design: Element "el_out" uses item.room, which its schema doesn't declare`,
        },
      ]);
    });

    test("inside a repeat an Element Slot can read the item; outside it, or a field the item lacks, can't", async () => {
      const workspace = await designed(
        [repeat("el_nights", "nights", [text("el_ok"), text("el_typo")]), text("el_outside")],
        {
          "el_ok.text": "{{ item.date }} in {{ item.room }}, night {{ forloop.index }}",
          "el_typo.text": "{{ item.dat }}",
          "el_outside.text": "{{ item.date }}",
        },
      );

      const { errors } = await refused(workspace);
      expect(errors.filter((check) => check.check === "variables")).toEqual([
        {
          check: "variables",
          message: `Slot "el_typo.text" (en-US) of ${template} uses item.dat, which its schema doesn't declare`,
        },
        {
          check: "variables",
          message: `Slot "el_outside.text" (en-US) of ${template} uses item.date, which its schema doesn't declare`,
        },
      ]);
    });

    test("a classic body Slot reading an undeclared variable is still only a warning", async () => {
      const workspace = await platform();
      await ok(
        workspace.put(slotPath("body"), { value: "<p>{{ nickname | default: 'you' }}</p>" }),
      );
      const published = await workspace.owner.post("/v1/publish");
      expect(published.status).toBe(201);
      const { checks } = (await published.json()) as { checks: Check[] };
      expect(checks).toEqual([expect.objectContaining({ check: "variables", level: "warning" })]);
    });

    test("an image that isn't https blocks the publish", async () => {
      const workspace = await designed(
        [{ id: "el_room", type: "image", src: "http://cdn.stayline.example/room.jpg" }],
        { "el_room.alt": "The room" },
      );

      expect((await refused(workspace)).errors).toEqual([
        {
          check: "urls",
          message: `${template} (en-US): an image comes from cdn.stayline.example/room.jpg, which mail apps won't load. Its address needs to start with https://`,
        },
      ]);
    });

    test("URLs inside a conditional the sample doesn't show are checked too", async () => {
      const workspace = await designed(
        [
          {
            id: "el_if",
            type: "conditional",
            condition: { variable: "tier", equals: "silver" },
            children: [
              { id: "el_img", type: "image", src: "http://cdn.stayline.example/silver.jpg" },
              { id: "el_btn", type: "button", url: "/bookings/{{ bookingId }}" },
              { id: "el_ok", type: "button", url: "{{ bookingId }}" },
            ],
          },
        ],
        { "el_img.alt": "Silver", "el_btn.label": "Book", "el_ok.label": "Ok" },
      );

      expect((await refused(workspace)).errors).toEqual([
        {
          check: "urls",
          message: `${template}'s Body design: an image (Element "el_img") comes from cdn.stayline.example/silver.jpg, which mail apps won't load. Its address needs to start with https://`,
        },
        {
          check: "urls",
          message: `${template}'s Body design: a button (Element "el_btn") goes to "/bookings/{{ bookingId }}", which isn't a full web address. Links need to start with https://`,
        },
      ]);
    });

    test("a section's background image must be absolute https, also inside a conditional the sample doesn't show", async () => {
      const workspace = await designed([
        hero("el_shown", "http://cdn.stayline.example/hero.jpg"),
        {
          id: "el_if",
          type: "conditional",
          condition: { variable: "tier", equals: "silver" },
          children: [
            hero("el_relative", "/images/{{ tier }}.jpg"),
            hero("el_ok", "{{ tier }}.jpg"),
          ],
        },
      ]);

      expect((await refused(workspace)).errors).toEqual([
        {
          check: "urls",
          message: `${template}'s Body design: a background image (Element "el_relative") comes from "/images/{{ tier }}.jpg", which mail apps won't load. Its address needs to start with https://`,
        },
        {
          check: "urls",
          message: `${template} (en-US): a background image comes from cdn.stayline.example/hero.jpg, which mail apps won't load. Its address needs to start with https://`,
        },
      ]);
    });

    test("a social icon's image must be absolute https and its link https, mailto: or tel:, also inside a conditional", async () => {
      const workspace = await designed([
        {
          id: "el_social",
          type: "social",
          items: [
            {
              network: "facebook",
              href: "https://facebook.com/stayline",
              src: "http://cdn.stayline.example/fb.png",
            },
            { network: "x", href: "javascript:alert(1)" },
          ],
        },
        {
          id: "el_if",
          type: "conditional",
          condition: { variable: "tier", equals: "silver" },
          children: [
            {
              id: "el_hidden",
              type: "social",
              items: [{ network: "youtube", href: "http://youtube.com/stayline" }],
            },
          ],
        },
      ]);

      expect((await refused(workspace)).errors).toEqual([
        {
          check: "urls",
          message: `${template}'s Body design: a link (Element "el_hidden") goes to youtube.com/stayline, which isn't a secure address. Links need to start with https://`,
        },
        {
          check: "urls",
          message: `${template} (en-US): an image comes from cdn.stayline.example/fb.png, which mail apps won't load. Its address needs to start with https://`,
        },
        {
          check: "urls",
          message: expect.stringMatching(/javascript:alert\(1\)/),
        },
      ]);
    });

    test("a section's background image can't hold what would end its CSS url(): quotes, brackets, a backslash or spaces", async () => {
      const workspace = await designed([
        {
          id: "el_hero",
          type: "section",
          style: {
            backgroundImage: "https://cdn.stayline.example/a').jpg?{{ tier | default: 'x' }}",
          },
          children: [],
        },
      ]);

      expect((await refused(workspace)).errors).toEqual([
        {
          check: "urls",
          message: `${template}'s Body design: a background image (Element "el_hero") has an address with quotes, brackets, backslashes or spaces in it, which mail apps can't read: rename the image's file without them, or upload it again`,
        },
      ]);
    });

    test("URLs in a design are Liquid-checked like Slots", async () => {
      const workspace = await designed(
        [{ id: "el_cta", type: "button", url: "https://x.example/{% render 'evil' %}" }],
        { "el_cta.label": "Book" },
      );

      expect(await refused(workspace)).toEqual({
        code: "liquid_not_allowed",
        errors: [
          {
            check: "liquid",
            message: expect.stringMatching(
              /^Element "el_cta" URL of booking\.confirmed: \{% render %\} isn't allowed/,
            ),
          },
        ],
      });
    });

    test("a Layout that doesn't print the body alone in an <mj-text> can't take a design", async () => {
      const workspace = await designed([{ id: "el_hi", type: "text" }], { "el_hi.text": "Hi" });
      await ok(
        workspace.put("/v1/layout", {
          mjml: "<mjml><mj-body><mj-section><mj-column><mj-text>Dear guest, {{ slot.body }}</mj-text></mj-column></mj-section></mj-body></mjml>",
        }),
      );

      expect((await refused(workspace)).errors).toEqual([
        {
          check: "design",
          message: `${template}'s Body design: the Layout must print {{ slot.body }} once, alone in an <mj-text> in an <mj-column>, for a Body design to take its place`,
        },
      ]);
    });

    test("a designed email over Gmail's size limit publishes with a warning", async () => {
      const elements = Array.from({ length: 60 }, (_, i) => ({ id: `el_t${i}`, type: "text" }));
      const workspace = await designed(
        elements,
        Object.fromEntries(elements.map(({ id }) => [`${id}.text`, "x".repeat(2000)])),
      );

      const published = await ok(workspace.owner.post("/v1/publish"));
      const { checks } = (await published.json()) as { checks: { check: string; level: string }[] };
      expect(checks.filter((check) => check.check === "size")).toEqual([
        expect.objectContaining({
          level: "warning",
          message: expect.stringContaining("Gmail will cut this email off"),
        }),
      ]);
    });

    test("a design's Element Slots count as placed; one no design shows is still a warning", async () => {
      const workspace = await designed([{ id: "el_hi", type: "text" }], { "el_hi.text": "Hi" });
      await ok(workspace.put(slotPath("el_gone.text"), { value: "Orphan" }));

      const published = await workspace.owner.post("/v1/publish");
      expect(published.status).toBe(201);
      const { checks } = (await published.json()) as { checks: Check[] };
      expect(checks).toEqual([
        expect.objectContaining({
          check: "slots",
          level: "warning",
          message: `Slot "el_gone.text" of ${template} isn't placed by the Layout, so no email shows it`,
        }),
      ]);
    });
  });

  describe("the Version diff", () => {
    test("names the Elements each design added, removed, moved or changed, by ID", async () => {
      const workspace = await platform();
      await write(workspace, [
        [
          designPath,
          {
            design: {
              version: 1,
              elements: [
                text("el_a"),
                button("el_b"),
                { id: "el_row", type: "columns", children: [[text("el_l")], [text("el_r")]] },
                text("el_c"),
              ],
            },
          },
        ],
      ]);
      await ok(workspace.owner.post("/v1/publish"));

      await write(workspace, [
        [
          designPath,
          {
            design: {
              version: 1,
              elements: [
                button("el_b", { buttonColor: "#ff0000" }),
                text("el_a"),
                { id: "el_row", type: "columns", children: [[], [text("el_r"), text("el_c")]] },
                { id: "el_gap", type: "spacer", height: 16 },
              ],
            },
          },
        ],
      ]);
      const published = (await (await ok(workspace.owner.post("/v1/publish"))).json()) as {
        version: number;
      };

      const version = (await (
        await ok(workspace.get(`/v1/versions/${published.version}`))
      ).json()) as { diff: { designs?: unknown[] } };
      expect(version.diff.designs).toEqual([
        {
          path: `templates/${template}/body-design`,
          template,
          added: ["el_gap"],
          removed: ["el_l"],
          moved: ["el_a", "el_c"],
          changed: ["el_b"],
        },
      ]);

      // The drafts' review shows the same, before a publish.
      await write(workspace, [[designPath, textDesign("el_own")]]);
      const drafts = (await (await ok(workspace.get("/v1/drafts"))).json()) as {
        changes: { designs?: unknown[] };
      };
      expect(drafts.changes.designs).toEqual([
        {
          path: `templates/${template}/body-design`,
          template,
          added: ["el_own"],
          removed: ["el_b", "el_a", "el_row", "el_r", "el_c", "el_gap"],
          moved: [],
          changed: [],
        },
      ]);
    });

    test("gives each Element it names its type and en-US text", async () => {
      const workspace = await platform();
      await write(workspace, [
        [
          designPath,
          { design: { version: 1, elements: [text("el_hi"), button("el_cta"), text("el_bye")] } },
        ],
        [slotPath("el_hi.text"), { value: "<p>Hi {{ firstName }}</p>" }],
        [slotPath("el_cta.label"), { value: "See your booking" }],
        [slotPath("el_bye.text"), { value: "<p>Bye</p>" }],
      ]);
      await ok(workspace.owner.post("/v1/publish"));

      // The design drops a text and moves the button, which is relabelled.
      await write(workspace, [
        [designPath, { design: { version: 1, elements: [button("el_cta"), text("el_hi")] } }],
        [slotPath("el_cta.label"), { value: "Your stay" }],
        [slotPath("el_hi.text", "fr"), { value: "<p>Salut</p>" }],
      ]);
      const drafts = (await (await ok(workspace.get("/v1/drafts"))).json()) as {
        changes: { elements?: unknown };
      };
      expect(drafts.changes.elements).toEqual({
        // Removed from the design: named from before, with the text it had.
        el_bye: { type: "text", text: "<p>Bye</p>" },
        // Moved and relabelled: named with its text now.
        el_cta: { type: "button", text: "Your stay" },
        // Named by its fr Element Slot path: the en-US text.
        el_hi: { type: "text", text: "<p>Hi {{ firstName }}</p>" },
      });
    });

    test("says, for a new design, the body text the Template used before it", async () => {
      const workspace = await platform();
      await ok(workspace.owner.post("/v1/publish"));
      await write(workspace, [
        [designPath, textDesign("el_hi")],
        [slotPath("el_hi.text"), { value: "<p>Classic body</p><p>More</p>" }],
      ]);
      const drafts = (await (await ok(workspace.get("/v1/drafts"))).json()) as {
        changes: { classicBody?: unknown };
      };
      // The live body the design replaces.
      expect(drafts.changes.classicBody).toEqual({
        [`templates/${template}/body-design`]: "<p>Classic body</p>",
      });
    });
  });
});
