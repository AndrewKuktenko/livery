/**
 * Emails fit phones (issue #90, docs/adr/0104): on screens under 480px, text over 24px shrinks
 * to two thirds (never under 24px), side padding over 24px becomes 24px, and a social row too
 * wide for a phone tightens its spacing to keep one row. A Text can choose its own phone size.
 */
import {
  BodyDesign,
  DEFAULT_LAYOUT,
  phoneIconPadding,
  phoneLineHeight,
  phoneSidePadding,
  phoneTextSize,
} from "@livery/contract";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi } from "./harness.ts";

const template = "booking.confirmed";

/** The email the SDK renders once `elements` and their `texts` are published. */
async function email(
  api: TestApi,
  elements: unknown[],
  texts: Record<string, string> = {},
  details: { schema: object; sample: Record<string, unknown> } = {
    schema: { type: "object" },
    sample: {},
  },
  /** A Layout of the Workspace's own, else the default. */
  layout?: string,
  /** What the design is on phones: fitted by the rule (absent), or kept as designed. */
  phones?: "keep",
): Promise<string> {
  const workspace = await api.createWorkspace("Harbour");
  const put = async (path: string, body: unknown) => {
    const response = await workspace.put(path, body);
    if (response.status >= 300) throw new Error(`${path}: ${await response.text()}`);
  };
  if (layout) await put("/v1/layout", { mjml: layout });
  await put(`/v1/templates/${template}`, details);
  await put(`/v1/templates/${template}/slots/subject/en-US`, { value: "Hi" });
  await put(`/v1/templates/${template}/body-design`, {
    design: { version: 1, elements, ...(phones && { phones }) },
  });
  for (const [slot, value] of Object.entries(texts)) {
    await put(`/v1/templates/${template}/slots/${slot}/en-US`, { value });
  }
  const published = await workspace.owner.post("/v1/publish");
  if (published.status >= 300) throw new Error(await published.text());
  const livery = createLivery({
    apiKey: await workspace.sdkKey(),
    baseUrl: BASE_URL,
    fetch: api.fetch,
    publicKeys: api.publicKeys,
    cacheDir: false,
  });
  try {
    return (await livery.render({ template, data: details.sample })).html;
  } finally {
    livery.close();
  }
}

/** The classes of the element whose (escaped) words or attribute `marker` follows its tag. */
function classesAround(html: string, marker: string): string[] {
  const at = html.indexOf(marker);
  if (at === -1) throw new Error(`${marker} isn't in the email`);
  const before = html.slice(0, at);
  const open = before.lastIndexOf(' class="');
  const value = before.slice(open + 8, before.indexOf('"', open + 8));
  return value.split(/\s+/).filter((name) => name.startsWith("lv-p-"));
}

const text = (id: string, style: object) => ({ id, type: "text", style });

/** Whether a design takes a Text whose size on phones is `phoneFontSize`. */
const acceptsPhoneSize = (phoneFontSize: number) =>
  BodyDesign.safeParse({
    version: 1,
    elements: [{ id: "el_t", type: "text", style: { phoneFontSize } }],
  }).success;

/** Whether a design takes `phones` as what it is on phones. */
const acceptsPhones = (phones: unknown) =>
  BodyDesign.safeParse({ version: 1, elements: [], phones }).success;

describe("phone classes on a design's blocks", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("a 48px Text with a 58px line height is tagged for 32px on 39px", async () => {
    const html = await email(api, [text("el_big", { fontSize: 48, lineHeight: 58 })], {
      "el_big.text": "<p>Big words</p>",
    });
    expect(classesAround(html, "Big words")).toEqual(
      expect.arrayContaining(["lv-p-f32", "lv-p-l39"]),
    );
  });

  test("a Text's own phone size wins, its line height in proportion", async () => {
    const html = await email(
      api,
      [text("el_nav", { fontSize: 20, lineHeight: 24, phoneFontSize: 12 })],
      { "el_nav.text": "<p>Men Women</p>" },
    );
    expect(classesAround(html, "Men Women")).toEqual(
      expect.arrayContaining(["lv-p-f12", "lv-p-l14"]),
    );
  });

  test("a 30px button label is tagged for 24px", async () => {
    const html = await email(
      api,
      [{ id: "el_b", type: "button", url: "https://example.com", style: { fontSize: 30 } }],
      { "el_b.label": "SHOP NOW" },
    );
    expect(html).toMatch(/class="[^"]*\blv-p-b24\b/);
  });

  test("a Text's side padding over 24px is tagged for 24px", async () => {
    const html = await email(api, [text("el_p", { padding: "0 50px" })], {
      "el_p.text": "<p>Padded words</p>",
    });
    expect(classesAround(html, "Padded words")).toEqual(["lv-p-pl24", "lv-p-pr24"]);
  });

  test("a Box's and a row's side padding over 24px are tagged for 24px", async () => {
    const html = await email(
      api,
      [
        {
          id: "el_box",
          type: "section",
          style: { padding: "20px 40px" },
          children: [text("el_in", {})],
        },
        {
          id: "el_row",
          type: "columns",
          style: { row: { padding: "20px 70px" } },
          children: [[text("el_a", {})], [text("el_b", {})]],
        },
      ],
      { "el_in.text": "<p>In</p>", "el_a.text": "<p>A</p>", "el_b.text": "<p>B</p>" },
    );
    expect(html.match(/class="[^"]*\blv-p-sl24 lv-p-sr24\b/g)?.length).toBe(2);
  });

  test("six icons at 34px with 38px around each keep one row in the room a phone leaves them", async () => {
    const networks = ["instagram", "tiktok", "facebook", "pinterest", "youtube", "linkedin"];
    const row = (padding?: string) => ({
      id: "el_s",
      type: "social",
      items: networks.map((network) => ({ network, href: `https://${network}.com/rei` })),
      style: { iconSize: 34, iconPadding: 38, ...(padding !== undefined && { padding }) },
    });
    // Inside MJML's own 25px at each side: 325px for six icons of 34.
    expect((await email(api, [row()])).match(/<tr class="lv-p-i10"/g)?.length).toBe(6);
    // With no room at the sides: all 375px.
    expect((await email(api, [row("0")])).match(/<tr class="lv-p-i14"/g)?.length).toBe(6);
  });

  test("a Layout's own defaults aren't rewritten, so nothing grows on phones, and its class stays", async () => {
    const layout = DEFAULT_LAYOUT.replace(
      '<mj-text color="{{ theme.textColor }}" font-size="16px" line-height="24px" />',
      '<mj-text color="{{ theme.textColor }}" font-size="28px" line-height="34px" padding="10px 40px" css-class="layout-text" />',
    );
    expect(layout).not.toBe(DEFAULT_LAYOUT);
    const html = await email(
      api,
      [text("el_small", { fontSize: 14, padding: "0 8px" }), text("el_big", { fontSize: 48 })],
      { "el_small.text": "<p>Small words</p>", "el_big.text": "<p>Big words</p>" },
      undefined,
      layout,
    );
    // A small Text stays small on phones: no phone class from the Layout's 28px default.
    expect(classesAround(html, "Small words")).toEqual([]);
    // A big one shrinks, and keeps the Layout's own class.
    const at = html.indexOf("Big words");
    const cell = html.slice(html.lastIndexOf("<td", at), at);
    expect(cell).toMatch(/class="layout-text lv-p-f32[^"]*"/);
  });

  test("a Text's own phone size scales its words of a size of their own with it", async () => {
    const html = await email(api, [text("el_nav", { fontSize: 20, phoneFontSize: 12 })], {
      "el_nav.text":
        '<p>Men <span style="font-size: 20px">Women</span> <span style="font-size: 30px">Sale</span></p>',
    });
    expect(html).toMatch(/<span class="lv-p-w12"[^>]*>Women/);
    expect(html).toMatch(/<span class="lv-p-w18"[^>]*>Sale/);
  });

  test("a design kept as designed on phones shrinks nothing: its big text, label, words, headings, padding and social row", async () => {
    const html = await email(
      api,
      [
        text("el_big", { fontSize: 48, lineHeight: 58, padding: "0 40px" }),
        { id: "el_b", type: "button", url: "https://example.com", style: { fontSize: 30 } },
        {
          id: "el_box",
          type: "section",
          style: { padding: "20px 55px" },
          children: [text("el_in", {})],
        },
        {
          id: "el_s",
          type: "social",
          items: ["instagram", "tiktok", "facebook", "pinterest", "youtube", "linkedin"].map(
            (network) => ({ network, href: `https://${network}.com/rei` }),
          ),
          style: { iconSize: 34, iconPadding: 38 },
        },
      ],
      {
        "el_big.text": "<p>Big words</p>",
        "el_b.label": "SHOP NOW",
        "el_in.text": '<h1>Your coupon</h1><p>Save <span style="font-size: 48px">25%</span></p>',
      },
      undefined,
      undefined,
      "keep",
    );
    expect(html).not.toContain("lv-p-");
    expect(html).not.toContain("max-width:479px");
  });

  test("kept as designed, a Text's own phone size still applies", async () => {
    const html = await email(
      api,
      [text("el_nav", { fontSize: 20, lineHeight: 24, phoneFontSize: 12, padding: "0 40px" })],
      { "el_nav.text": "<p>Men Women</p>" },
      undefined,
      undefined,
      "keep",
    );
    expect(classesAround(html, "Men Women")).toEqual(["lv-p-f12", "lv-p-l14"]);
  });

  test("a design's phones are fitted or kept, and nothing else", () => {
    expect(acceptsPhones("fit")).toBe(true);
    expect(acceptsPhones("keep")).toBe(true);
    expect(acceptsPhones("shrink")).toBe(false);
  });

  test("a 16px Text with 20px side padding has no phone class", async () => {
    const html = await email(api, [text("el_small", { padding: "0 20px" })], {
      "el_small.text": "<p>Small words</p>",
    });
    expect(html).not.toContain("lv-p-");
  });
});

describe("the phone rule", () => {
  test("text over 24px becomes two thirds, never under 24px; smaller text stays", () => {
    const sizes = [16, 24, 25, 30, 36, 48, 72];
    expect(sizes.map(phoneTextSize)).toEqual([16, 24, 24, 24, 24, 32, 48]);
  });

  test("side padding over 24px becomes 24px", () => {
    expect([50, 24, 0].map(phoneSidePadding)).toEqual([24, 24, 0]);
  });

  test("a social row wider than a phone tightens its spacing to keep one row", () => {
    expect(phoneIconPadding(6, 34, 38)).toBe(14);
    expect(phoneIconPadding(6, 34, 14)).toBe(14);
    expect(phoneIconPadding(4, 20, 4)).toBe(4);
  });

  test("a line height scales with its text", () => {
    expect(phoneLineHeight(58, 48, 32)).toBe(39);
  });

  test("a Text's size on phones is whole pixels from 8 to 72", () => {
    expect([12, 7, 73, 12.5].map(acceptsPhoneSize)).toEqual([true, false, false, false]);
  });
});

describe("the phone style", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  const PHONE = "@media only screen and (max-width:479px){";

  test("the email's head holds a phone style with a rule per phone class", async () => {
    const html = await email(api, [text("el_big", { fontSize: 48, lineHeight: 58 })], {
      "el_big.text": "<p>Big words</p>",
    });
    const head = html.slice(0, html.indexOf("</head>"));
    expect(head).toContain(PHONE);
    expect(head).toContain(".lv-p-f32>div{font-size:32px!important}");
    expect(head).toContain(".lv-p-l39>div{line-height:39px!important}");
  });

  test("two 48px Texts share one rule", async () => {
    const html = await email(
      api,
      [text("el_one", { fontSize: 48 }), text("el_two", { fontSize: 48 })],
      { "el_one.text": "<p>One</p>", "el_two.text": "<p>Two</p>" },
    );
    expect(html.split(".lv-p-f32>div{").length - 1).toBe(1);
  });

  test("a 48px word in a 16px Text shrinks to 32px on phones", async () => {
    const html = await email(api, [text("el_w", {})], {
      "el_w.text": '<p>Save <span style="font-size: 48px">25%</span> today</p>',
    });
    expect(html).toMatch(/<span class="lv-p-w32" style="font-size: 48px; line-height: 60px">25%/);
    expect(html).toContain(".lv-p-w32{font-size:32px!important;line-height:40px!important}");
  });

  test("a heading over 24px in a 16px Text shrinks on phones", async () => {
    const html = await email(api, [text("el_h", {})], { "el_h.text": "<h1>Your coupon</h1>" });
    expect(html).toMatch(/<h1 class="lv-p-h24"[^>]*>Your coupon/);
    expect(html).toContain(".lv-p-h24{font-size:24px!important;line-height:1.2!important}");
  });

  test("a heading follows its Text's own phone size", async () => {
    const html = await email(api, [text("el_o", { fontSize: 20, phoneFontSize: 12 })], {
      "el_o.text": "<h2>Small on phones</h2>",
    });
    expect(html).toMatch(/<h2 class="lv-p-h18"/);
  });

  test("a span whose style Liquid writes is left as written", async () => {
    const html = await email(
      api,
      [text("el_l", {})],
      { "el_l.text": '<p><span style="font-size: 48px; color: {{ colour }}">Big</span></p>' },
      {
        schema: { type: "object", properties: { colour: { type: "string" } } },
        sample: { colour: "#ff0000" },
      },
    );
    expect(html).toContain('<span style="font-size: 48px; color: #ff0000">Big</span>');
  });

  test("an email with nothing to shrink has no phone style", async () => {
    const html = await email(api, [text("el_s", { padding: "0 20px" })], {
      "el_s.text": "<p>Small words</p>",
    });
    expect(html).not.toContain("max-width:479px");
  });
});
