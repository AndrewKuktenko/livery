/**
 * What a design can do with rows and spacing beyond ADR 0042: a text's paragraph spacing
 * (docs/adr/0089), a section outside the card (docs/adr/0090), and columns inside a section and
 * a row look of their own (docs/adr/0091). Each on the default Layout, as the SDK renders it.
 */
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const template = "booking.confirmed";
const designPath = `/v1/templates/${template}/body-design`;
const slotPath = (slot: string) => `/v1/templates/${template}/slots/${slot}/en-US`;
const schema = {
  type: "object",
  properties: {
    firstName: { type: "string" },
    vip: { type: "boolean" },
    charges: {
      type: "array",
      items: {
        type: "object",
        properties: { name: { type: "string" }, amount: { type: "string" } },
      },
    },
  },
};
const sample = {
  firstName: "Ada",
  vip: true,
  charges: [
    { name: "Room", amount: "€120" },
    { name: "Breakfast", amount: "€18" },
  ],
};

async function ok(response: Promise<Response>): Promise<Response> {
  const settled = await response;
  if (settled.status >= 300) throw new Error(`${settled.status}: ${await settled.text()}`);
  return settled;
}

const text = (id: string, style?: object) => ({ id, type: "text", ...(style && { style }) });
const columns = (id: string, children: unknown[][], props: object = {}) => ({
  id,
  type: "columns",
  children,
  ...props,
});
const box = (id: string, children: unknown[], props: object = {}) => ({
  id,
  type: "section",
  children,
  ...props,
});

/** A picture with no padding, filling its column unless it has a `width`. */
const picture = (id: string, width?: number) => ({
  id,
  type: "image",
  src: `https://cdn.harbour.example/${id}.png`,
  style: { padding: "0" },
  ...(width && { width }),
});

/** Three columns (33%, 34%, 33%), each one picture that fills it. */
const pictureRow = (id: string, props: object = {}) =>
  columns(id, [[picture(`${id}a`)], [picture(`${id}b`)], [picture(`${id}c`)]], {
    widths: [33, 34, 33],
    ...props,
  });

/** In `html`, the table of the picture described as `alt`, up to the end of the picture's tag. */
function pictureTable(html: string, alt: string): string {
  const at = html.indexOf(`alt="${alt}"`);
  return html.slice(html.lastIndexOf("<table", at), html.indexOf(">", at) + 1);
}

/** An icon beside its words, fitted to their content, as a contact row has them (ADR 0108). */
const contactRow = (props: object = {}) =>
  columns("el_contact", [[{ ...picture("el_pin", 24) }], [text("el_where")]], {
    fit: true,
    style: { verticalAlign: "middle" },
    ...props,
  });

/** In `html`, the `<table>` a fitted row is, from its tag to its own `</table>`. */
function fittedTable(html: string): string {
  const start = html.lastIndexOf('<table align="center"', html.indexOf('alt="Pin"'));
  const tags = /<table\b|<\/table>/g;
  tags.lastIndex = start;
  let depth = 0;
  for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
    depth += tag[0] === "</table>" ? -1 : 1;
    if (depth === 0) return html.slice(start, tag.index + "</table>".length);
  }
  throw new Error("The fitted row's table doesn't end");
}

/** `html` from the last section's own `<div>` on (MJML gives a section's the width of the email). */
function fromLastSection(html: string): string {
  // A row's `<div>` may have phone classes (docs/adr/0104).
  const starts = [...html.matchAll(/<div(?: class="[^"]*")? style="[^"]*max-width:\d+px;[^"]*"/g)];
  return html.slice(starts.at(-1)?.index ?? 0);
}

/** The opening tag of the column `<div>` that holds `words`: the nearest one before them. */
function boxCell(html: string, words: string): string {
  const upTo = html.slice(0, html.indexOf(words));
  const cells = [...upTo.matchAll(/<div class="mj-column[^>]*>/g)];
  return cells.at(-1)?.[0] ?? "";
}

/** How many times `needle` is in `haystack`. */
function count(haystack: string, needle: string | RegExp): number {
  return typeof needle === "string"
    ? haystack.split(needle).length - 1
    : (haystack.match(needle) ?? []).length;
}

/** A header band: a Box with a dark colour (or `style`), holding a line of text. */
const header = (style: object = { backgroundColor: "#445559", padding: "28px 32px 24px" }) =>
  box("el_head", [text("el_name", { color: "#ffffff" })], { style });
/** A footer band: a Box with a light colour, holding `children`. */
const footer = (children: unknown[] = [text("el_legal")]) =>
  box("el_foot", children, { style: { backgroundColor: "#f5eee6", padding: "24px 32px" } });

/**
 * Each section the card is written as, in order: its padding above and below in pixels, as its
 * row's `<td>` has it (`padding`, then `padding-top` and `padding-bottom` over it).
 */
function cardPadding(html: string): string[] {
  return [...html.matchAll(/<td style="([^"]*direction:ltr;[^"]*)"/g)].map(([, style]) => {
    const value = (name: string) => new RegExp(`(?:^|;)${name}:([^;]+)`).exec(style!)?.[1];
    const [top = "0", , bottom = top] = value("padding")!.split(" ");
    const side = (name: string, given: string) => parseInt(value(name) ?? given, 10);
    return `${side("padding-top", top)} ${side("padding-bottom", bottom)}`;
  });
}

describe("rows and spacing in a design", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /** A Workspace with this design and these texts, as drafts. */
  async function drafted(
    elements: unknown[],
    texts: Record<string, string>,
    theme: Record<string, string> = {},
  ): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Harbour");
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(workspace.put(designPath, { design: { version: 1, elements } }));
    for (const [slot, value] of Object.entries(texts)) {
      await ok(workspace.put(slotPath(slot), { value }));
    }
    for (const [field, value] of Object.entries(theme)) {
      await ok(workspace.put(`/v1/theme/${field}`, { value }));
    }
    return workspace;
  }

  /** The email the SDK renders once the drafts are published. */
  async function email(
    elements: unknown[],
    texts: Record<string, string>,
    theme: Record<string, string> = {},
  ): Promise<{ html: string; text: string }> {
    const workspace = await drafted(elements, texts, theme);
    await ok(workspace.owner.post("/v1/publish"));
    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      const rendered = await livery.render({ template, data: sample });
      return { html: rendered.html, text: rendered.text };
    } finally {
      livery.close();
    }
  }

  async function refusal(elements: unknown[]): Promise<{ status: number; message: string }> {
    const workspace = await api.createWorkspace("Harbour");
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    const response = await workspace.put(designPath, { design: { version: 1, elements } });
    const body = (await response.json()) as { error?: { message?: string } };
    return { status: response.status, message: body.error?.message ?? "" };
  }

  describe("a text's paragraph spacing", () => {
    const paragraphs = "<p>Hi {{ firstName }}</p><p>Second</p><p>Third</p>";

    test("left out, its paragraphs are as written: the mail app spaces them", async () => {
      const { html } = await email([text("el_a")], { "el_a.text": paragraphs });
      expect(html).toContain("<p>Hi Ada</p><p>Second</p><p>Third</p>");
    });

    test("set, that many pixels are between its paragraphs, none above the first or below the last", async () => {
      const { html, text: plain } = await email(
        [text("el_a", { paragraphSpacing: 6, padding: "0" })],
        { "el_a.text": paragraphs },
      );
      expect(html).toContain(
        '<p style="margin:0 0 6px">Hi Ada</p><p style="margin:0 0 6px">Second</p><p style="margin:0">Third</p>',
      );
      // Its own padding is all the space around it: none, so it touches its neighbours.
      expect(html).toMatch(
        /<td[^>]*style="[^"]*padding:0px;[^"]*"[^>]*>\s*<div[^>]*>\s*<p style="margin:0 0 6px">Hi Ada/,
      );
      expect(plain).toContain("Hi Ada");
      expect(plain).toContain("Third");
    });

    test("0 sets its paragraphs on each other, and headings and lists follow, a paragraph in a list not", async () => {
      const { html } = await email([text("el_a", { paragraphSpacing: 0 })], {
        "el_a.text":
          '<h2>Title</h2><p style="text-align:center">One</p><ul><li><p>Item</p></li></ul><p>Last</p>',
      });
      expect(html).toContain(
        '<h2 style="margin:0 0 0px">Title</h2><p style="margin:0 0 0px;text-align:center">One</p><ul style="margin:0 0 0px"><li><p>Item</p></li></ul><p style="margin:0">Last</p>',
      );
    });

    test("set, it is between a list's items too, and between a paragraph and a list", async () => {
      const { html } = await email([text("el_a", { paragraphSpacing: 12 })], {
        "el_a.text":
          '<p>Bring</p><ul><li>ID</li><li style="color:#123456">Booking</li><li>Smile<ol><li>a</li><li>b</li></ol></li></ul><p>See you</p>',
      });
      expect(html).toContain(
        '<p style="margin:0 0 12px">Bring</p><ul style="margin:0 0 12px"><li style="margin:0 0 12px">ID</li><li style="margin:0 0 12px;color:#123456">Booking</li><li>Smile<ol><li style="margin:0 0 12px">a</li><li>b</li></ol></li></ul><p style="margin:0">See you</p>',
      );
    });

    test("not set, a list's items are as the mail app has them", async () => {
      const { html } = await email([text("el_a")], {
        "el_a.text": "<ul><li>ID</li><li>Booking</li></ul>",
      });
      expect(html).toContain("<ul><li>ID</li><li>Booking</li></ul>");
    });

    test("each text has its own: one beside it keeps the mail app's", async () => {
      const { html } = await email([text("el_a", { paragraphSpacing: 20 }), text("el_b")], {
        "el_a.text": "<p>One</p><p>Two</p>",
        "el_b.text": "<p>Three</p><p>Four</p>",
      });
      expect(html).toContain('<p style="margin:0 0 20px">One</p><p style="margin:0">Two</p>');
      expect(html).toContain("<p>Three</p><p>Four</p>");
    });

    test.each([-1, 41, 6.5])("a spacing of %d px is refused", async (paragraphSpacing) => {
      expect((await refusal([text("el_a", { paragraphSpacing })])).status).toBe(400);
    });
  });

  describe("a heading in a text", () => {
    test("in a text with a size or line height of its own, it scales from the size with a line height of its own", async () => {
      const { html } = await email(
        [text("el_a", { fontSize: 32, lineHeight: 40 }), text("el_b", { lineHeight: 30 })],
        {
          "el_a.text":
            '<h1>Big</h1><h2 style="text-align: center">Middle</h2><h3>Small</h3><p>Words</p>',
          "el_b.text": '<h1 style="line-height:50px">Own</h1>',
        },
      );
      // Each also carries its size on phones (docs/adr/0104).
      expect(html).toContain(
        '<h1 class="lv-p-h43" style="font-size:2em;line-height:1.2">Big</h1><h2 class="lv-p-h32" style="font-size:1.5em;line-height:1.25;text-align: center">Middle</h2><h3 class="lv-p-h25" style="font-size:1.17em;line-height:1.3">Small</h3><p>Words</p>',
      );
      // A line height of its own still wins.
      expect(html).toContain(
        '<h1 class="lv-p-h24" style="font-size:2em;line-height:1.2;line-height:50px">Own</h1>',
      );
    });

    test("in a text with neither, it is as the mail app has it", async () => {
      const { html } = await email([text("el_a")], { "el_a.text": "<h1>Title</h1>" });
      // Only its size on phones is Livery's (docs/adr/0104).
      expect(html).toContain('<h1 class="lv-p-h24">Title</h1>');
    });
  });

  describe("a link whose words are given a colour", () => {
    test("is that colour itself, so its underline is too, not the Theme's link colour", async () => {
      const { html } = await email(
        [text("el_a")],
        {
          "el_a.text":
            '<p><a href="https://stayline.example/book"><span style="color: #ffffff">Book now</span></a> or ' +
            '<a href="https://stayline.example/call" style="font-weight:700"><strong><span style="color:#ffcc00;">call {{ firstName }}</span></strong></a></p>',
        },
        { primaryColor: "#0a7d5c" },
      );
      expect(html).toContain(
        '<a href="https://stayline.example/book" style="color:#ffffff"><span style="color: #ffffff">Book now</span></a>',
      );
      expect(html).toContain(
        '<a href="https://stayline.example/call" style="color:#ffcc00;font-weight:700"><strong><span style="color:#ffcc00;">call Ada</span></strong></a>',
      );
    });

    test("in part, or with a colour of its own, stays as written", async () => {
      const written =
        '<p><a href="https://stayline.example/a">See <span style="color: #ffffff">this</span></a> ' +
        '<a href="https://stayline.example/b"><span style="color: #ffffff">one</span> <span style="color: #000000">two</span></a> ' +
        '<a href="https://stayline.example/c" style="color: #123456"><span style="color: #ffffff">kept</span></a> ' +
        '<a href="https://stayline.example/d">plain</a></p>';
      const { html } = await email([text("el_a")], { "el_a.text": written });
      expect(html).toContain(written);
    });
  });

  describe("a section outside the card", () => {
    const CARD = "background:#fdf6ec;background-color:#fdf6ec;";

    test("at the end, it is under the card on the page, with none of the card's look", async () => {
      const { html, text: plain } = await email(
        [text("el_a"), box("el_out", [text("el_b")], { outside: true })],
        { "el_a.text": "<p>On the card</p>", "el_b.text": "<p>Unsubscribe</p>" },
        { cardColor: "#fdf6ec", cardRadius: "12", cardBorderWidth: "1" },
      );
      // One card, whole: both its edges, before the section.
      expect(count(html, `<div style="${CARD}`)).toBe(1);
      const card = html.indexOf(CARD);
      const outside = html.indexOf("Unsubscribe");
      expect(html.indexOf("On the card")).toBeGreaterThan(card);
      const between = html.slice(html.indexOf("On the card"), outside);
      // The section's own table has no card colour, corners or border.
      const own = fromLastSection(between);
      expect(own).not.toContain("#fdf6ec");
      expect(own).not.toContain("border-radius");
      expect(own).not.toContain("border:1px");
      expect(html).toMatch(/border-radius:12px/);
      expect(plain.indexOf("On the card")).toBeLessThan(plain.indexOf("Unsubscribe"));
    });

    test("at the start, the card starts under it with its top edge", async () => {
      const { html } = await email(
        [box("el_out", [text("el_b")], { outside: true }), text("el_a")],
        { "el_a.text": "<p>On the card</p>", "el_b.text": "<p>View online</p>" },
        { cardColor: "#fdf6ec" },
      );
      expect(count(html, `<div style="${CARD}`)).toBe(1);
      expect(html.indexOf("View online")).toBeLessThan(html.indexOf(CARD));
      // The card keeps its padding above its first block.
      expect(html.slice(html.indexOf(CARD))).toMatch(/padding:20px 0;/);
    });

    test("in the middle, the card ends above it and starts again below", async () => {
      const { html } = await email(
        [text("el_a"), box("el_out", [text("el_b")], { outside: true }), text("el_c")],
        {
          "el_a.text": "<p>First card</p>",
          "el_b.text": "<p>Between</p>",
          "el_c.text": "<p>Second card</p>",
        },
        { cardColor: "#fdf6ec", cardRadius: "12" },
      );
      expect(count(html, `<div style="${CARD}`)).toBe(2);
      // Each card is whole: all four corners, not a top and a bottom half.
      expect(count(html, /border-radius:12px;/g)).toBeGreaterThanOrEqual(2);
      expect(html).not.toMatch(/border-radius:12px 12px 0 0|border-radius:0 0 12px 12px/);
      const [first, between, second] = ["First card", "Between", "Second card"].map((words) =>
        html.indexOf(words),
      ) as [number, number, number];
      expect(first).toBeLessThan(between);
      expect(between).toBeLessThan(second);
    });

    test("no empty card is written before, between or after sections outside the card", async () => {
      const outside = (id: string) => box(id, [text(`${id}text`)], { outside: true });
      const theme = { cardColor: "#fdf6ec", cardRadius: "12", cardBorderWidth: "1" };
      const { html } = await email(
        [outside("el_o1"), outside("el_o2"), text("el_a"), outside("el_o3"), outside("el_o4")],
        {
          "el_o1text.text": "<p>Above one</p>",
          "el_o2text.text": "<p>Above two</p>",
          "el_a.text": "<p>On the card</p>",
          "el_o3text.text": "<p>Below one</p>",
          "el_o4text.text": "<p>Below two</p>",
        },
        theme,
      );
      // One card, around the text: nothing with the card's colour, corners or border anywhere
      // else.
      expect(count(html, `<div style="${CARD}`)).toBe(1);
      const card = html.indexOf(CARD);
      // Up to the card's own start (Outlook's table for it comes just before its `<div>`).
      const before = html.slice(html.indexOf("<body"), html.lastIndexOf("<!--[if mso", card));
      const after = html.slice(html.indexOf("Below one"));
      for (const part of [before, after]) {
        expect(part).not.toContain("#fdf6ec");
        expect(part).not.toContain("border-radius:12px");
        expect(part).not.toContain("border:1px");
      }
      expect(before).toContain("Above two");
      expect(html.indexOf("On the card")).toBeGreaterThan(card);
      // The two below follow each other with nothing between them.
      expect(html.slice(html.indexOf("Below one"), html.indexOf("Below two"))).not.toContain(
        "#fdf6ec",
      );

      // With nothing on the card, there is no card at all.
      const only = await email(
        [outside("el_o1"), outside("el_o2")],
        { "el_o1text.text": "<p>Above one</p>", "el_o2text.text": "<p>Above two</p>" },
        theme,
      );
      expect(only.html).not.toContain("#fdf6ec");
      expect(only.html).not.toContain("border-radius:12px");
    });

    test("its own colour, padding and margin are its own, on the page", async () => {
      const { html } = await email(
        [
          text("el_a"),
          box("el_out", [text("el_b")], {
            outside: true,
            style: { backgroundColor: "#0f172a", padding: "8px 16px", margin: 24 },
          }),
        ],
        { "el_a.text": "<p>On the card</p>", "el_b.text": "<p>Unsubscribe</p>" },
      );
      const own = html.slice(html.indexOf("On the card"), html.indexOf("Unsubscribe"));
      expect(own).toContain("background-color:#0f172a");
      expect(own).toContain("padding:8px 16px");
      expect(own).toMatch(/padding:0px;padding-left:24px;padding-right:24px;/);
    });

    test("only a top-level section can be outside the card", async () => {
      const refused = await refusal([
        {
          id: "el_if",
          type: "conditional",
          condition: { variable: "vip" },
          children: [box("el_out", [], { outside: true })],
        },
      ]);
      expect(refused.status).toBe(400);
      expect(refused.message).toContain("only a section at the top level can be outside the card");
    });
  });

  describe("columns inside a section", () => {
    test("each is a row of the section, which frames them all: its colour on each, its edges on the first and last", async () => {
      const { html } = await email(
        [
          text("el_top"),
          box(
            "el_box",
            [
              text("el_head"),
              columns("el_row", [[text("el_l")], [text("el_r")]], { widths: [70, 30] }),
              text("el_foot"),
            ],
            {
              style: {
                backgroundColor: "#eef2ff",
                borderRadius: 12,
                borderColor: "#c7d2fe",
                padding: "16px 24px",
                margin: 20,
              },
            },
          ),
        ],
        {
          "el_top.text": "<p>Your charges</p>",
          "el_head.text": "<p>Charges</p>",
          "el_l.text": "<p>Room</p>",
          "el_r.text": "<p>€120</p>",
          "el_foot.text": "<p>Thank you</p>",
        },
      );
      const from = (words: string) => {
        const before = html.slice(0, html.indexOf(words));
        return before.slice(before.lastIndexOf('<div style="background:#eef2ff'));
      };
      // The first row has the top corners, border and padding; the columns' row the sides only.
      const head = from("Charges");
      expect(head).toContain("border-radius:12px 12px 0 0");
      expect(head).toContain("border-top:1px solid #c7d2fe");
      expect(head).not.toContain("border-bottom:1px solid #c7d2fe");
      expect(head).toMatch(/padding:16px 24px;padding-bottom:0px;/);
      const row = from("Room");
      expect(row).not.toContain("border-radius");
      expect(row).toContain("border-left:1px solid #c7d2fe");
      expect(row).not.toContain("border-top:1px solid #c7d2fe");
      expect(row).toMatch(/padding:16px 24px;padding-bottom:0px;padding-top:0px;/);
      expect(row).toContain("mj-column-per-70");
      const foot = from("Thank you");
      expect(foot).toContain("border-radius:0 0 12px 12px");
      expect(foot).toContain("border-bottom:1px solid #c7d2fe");
      // The card shows 20 px each side of it, and Outlook gets the width inside.
      expect(html).toMatch(/padding:20px 0;padding-left:20px;padding-right:20px;padding-top:0px;/);
      expect(html).toContain('style="width:560px;"');
      expect(html.indexOf("Room")).toBeLessThan(html.indexOf("€120"));
    });

    test("a repeat of rows in a section is a table: a row for each item", async () => {
      const { html } = await email(
        [
          box(
            "el_box",
            [
              {
                id: "el_each",
                type: "repeat",
                variable: "charges",
                children: [columns("el_row", [[text("el_l")], [text("el_r")]])],
              },
            ],
            { style: { borderColor: "#d4d4d8", borderRadius: 8 } },
          ),
        ],
        { "el_l.text": "<p>{{ item.name }}</p>", "el_r.text": "<p>{{ item.amount }}</p>" },
      );
      for (const words of ["Room", "€120", "Breakfast", "€18"]) expect(html).toContain(words);
      // An empty row before and after the repeat carries the section's top and bottom edge.
      expect(html).toContain("border-top:1px solid #d4d4d8");
      expect(html).toContain("border-bottom:1px solid #d4d4d8");
    });

    test("a row's own colour inside a section is that row's stripe", async () => {
      const { html } = await email(
        [
          box(
            "el_box",
            [
              columns("el_head", [[text("el_a")], [text("el_b")]], {
                style: { row: { backgroundColor: "#e0e7ff", padding: "4px 0" } },
              }),
              columns("el_row", [[text("el_c")], [text("el_d")]]),
            ],
            { style: { backgroundColor: "#ffffff" } },
          ),
        ],
        {
          "el_a.text": "<p>Item</p>",
          "el_b.text": "<p>Price</p>",
          "el_c.text": "<p>Room</p>",
          "el_d.text": "<p>€120</p>",
        },
      );
      const before = (words: string) => {
        const upTo = html.slice(0, html.indexOf(words));
        return fromLastSection(upTo);
      };
      expect(before("Item")).toContain("background:#e0e7ff");
      expect(before("Item")).toContain("padding:4px 0px 4px 0px");
      expect(before("Room")).toContain("background:#ffffff");
    });

    test("a row's own padding inside a section is added to the section's for that row, not in its place", async () => {
      const { html } = await email(
        [
          box(
            "el_box",
            [
              columns("el_head", [[text("el_a")], [text("el_b")]], {
                style: { row: { backgroundColor: "#e0e7ff", padding: "4px 6px" } },
              }),
              columns("el_row", [[text("el_c")], [text("el_d")]], {
                style: { row: { padding: "2px" } },
              }),
              columns("el_last", [[text("el_e")], [text("el_f")]]),
            ],
            { style: { backgroundColor: "#ffffff", padding: "16px 24px" } },
          ),
        ],
        {
          "el_a.text": "<p>Item</p>",
          "el_b.text": "<p>Price</p>",
          "el_c.text": "<p>Room</p>",
          "el_d.text": "<p>€120</p>",
          "el_e.text": "<p>Total</p>",
          "el_f.text": "<p>€138</p>",
        },
      );
      /** The padding of the row's own table cell: the nearest `padding:` before its words. */
      const rowPadding = (words: string) => {
        const upTo = html.slice(0, html.indexOf(words));
        const section = fromLastSection(upTo);
        return /<td[^>]*style="[^"]*?(padding:[^"]*?)text-align/.exec(section)?.[1];
      };
      // First row: the Box's top (16) and sides (24) plus its own 4 and 6; its own bottom.
      expect(rowPadding("Item")).toBe("padding:20px 30px 4px 30px;");
      // A middle row: the Box's sides plus its own 2 all round.
      expect(rowPadding("Room")).toBe("padding:2px 26px 2px 26px;");
      // A row with no padding of its own keeps the Box's: sides, and the bottom on the last.
      expect(rowPadding("Total")).toBe("padding:16px 24px;padding-top:0px;");
    });

    test("with a background image the section runs edge to edge, the image behind every row", async () => {
      const { html } = await email(
        [
          box("el_box", [text("el_a"), columns("el_row", [[text("el_l")], [text("el_r")]])], {
            style: {
              backgroundImage: "https://cdn.harbour.example/sea.jpg",
              backgroundColor: "#0c4a6e",
              padding: "24px",
              margin: 20,
            },
          }),
        ],
        {
          "el_a.text": "<p>Over the sea</p>",
          "el_l.text": "<p>Left</p>",
          "el_r.text": "<p>Right</p>",
        },
      );
      expect(html).toContain("url('https://cdn.harbour.example/sea.jpg')");
      // One image, on the wrapper (Outlook draws it once): its rows don't each repeat it.
      expect(count(html, "<v:rect")).toBe(1);
      expect(html).not.toContain("padding-left:20px");
    });

    test.each([
      [
        "columns in columns in a section",
        [box("el_box", [columns("el_a", [[columns("el_b", [[], []])], []])])],
        "email can't nest columns",
      ],
      ["a section in a section", [box("el_box", [box("el_in", [])])], "email can't nest sections"],
      [
        "a section in columns",
        [columns("el_a", [[box("el_in", [])], []])],
        "email can't nest sections",
      ],
    ])("%s is refused", async (_name, elements, message) => {
      const refused = await refusal(elements);
      expect(refused.status).toBe(400);
      expect(refused.message).toContain(message);
    });
  });

  describe("a row look on columns", () => {
    test("one background behind all its columns, with its corners, border, padding and margin", async () => {
      const { html } = await email(
        [
          text("el_top"),
          columns("el_row", [[text("el_l")], [text("el_r")]], {
            style: {
              row: {
                backgroundColor: "#ecfccb",
                borderRadius: 16,
                borderColor: "#84cc16",
                borderWidth: 2,
                padding: "12px",
                margin: 24,
              },
            },
          }),
        ],
        {
          "el_top.text": "<p>Offer</p>",
          "el_l.text": "<p>60% off</p>",
          "el_r.text": "<p>Free dessert</p>",
        },
        { cardColor: "#fffbeb" },
      );
      const upTo = html.slice(0, html.indexOf("60% off"));
      const row = upTo.slice(upTo.lastIndexOf('<div style="background:#ecfccb'));
      expect(row).toContain("border-radius:16px");
      for (const side of ["top", "right", "bottom", "left"]) {
        expect(row).toContain(`border-${side}:2px solid #84cc16`);
      }
      expect(row).toContain("padding:12px");
      // Its columns have no colour of their own: the row's is behind both, so no notch.
      expect(row).not.toMatch(/<td[^>]*background-color/);
      // The card shows around it.
      const around = upTo.slice(upTo.lastIndexOf("background:#fffbeb"));
      expect(around).toMatch(/padding-left:24px;padding-right:24px;/);
      expect(html).toContain('style="width:552px;"');
    });

    test("a background image fills the row, edge to edge", async () => {
      const { html } = await email(
        [
          columns("el_row", [[text("el_l")], [text("el_r")]], {
            style: { row: { backgroundImage: "https://cdn.harbour.example/sea.jpg" } },
          }),
        ],
        { "el_l.text": "<p>Left</p>", "el_r.text": "<p>Right</p>" },
      );
      expect(html).toContain("url('https://cdn.harbour.example/sea.jpg')");
      expect(html).toContain("v:fill");
    });

    test("a row's background image has its address checked like a section's: it must be https", async () => {
      const workspace = await drafted(
        [
          columns("el_row", [[text("el_l")], [text("el_r")]], {
            style: { row: { backgroundImage: "http://plain.example/sea.jpg" } },
          }),
        ],
        { "el_l.text": "<p>Left</p>", "el_r.text": "<p>Right</p>" },
      );
      const refused = await workspace.owner.post("/v1/publish");
      expect(refused.status).toBe(422);
      expect(JSON.stringify(await refused.json())).toContain("https");
    });

    test("pictures side by side fill their columns to the edge: no line of the row's colour between them", async () => {
      // 33% of 640 px is 211.2 px: a picture 211 px wide would leave a sliver of the row beside it.
      const { html } = await email(
        [
          columns("el_row", [[picture("el_a")], [picture("el_b")], [picture("el_c", 120)]], {
            widths: [33, 34, 33],
            style: { row: { backgroundColor: "#112233" } },
          }),
        ],
        { "el_a.alt": "a", "el_b.alt": "b", "el_c.alt": "c" },
        { emailWidth: "640" },
      );
      const imageTable = (alt: string) => {
        const upTo = html.slice(0, html.indexOf(`alt="${alt}"`));
        return upTo.slice(upTo.lastIndexOf("<table"));
      };
      for (const alt of ["a", "b"]) {
        expect(imageTable(alt)).toContain("min-width:100%");
        expect(imageTable(alt)).not.toMatch(/<td\s+style="width:\d+px;">/);
      }
      // A picture given a width keeps it.
      expect(imageTable("c")).toMatch(/<td\s+style="width:120px;">/);
      expect(imageTable("c")).not.toContain("min-width:100%");
    });

    test("a picture filling a column is never wider than it: nothing pins its pixels, in columns kept side by side on phones or stacking", async () => {
      // On a phone a third of the email is narrower than the 211 px the picture has at 640 px:
      // a width in pixels on its table or cell would push it over the next column.
      const pictures = ["el_keep", "el_stack"].flatMap((id) => [`${id}a`, `${id}b`, `${id}c`]);
      const { html } = await email(
        [pictureRow("el_keep", { keepSideBySide: true }), pictureRow("el_stack")],
        Object.fromEntries(pictures.map((id) => [`${id}.alt`, id])),
        { emailWidth: "640" },
      );
      expect(html).toContain("mj-outlook-group-fix");
      // The email as every mail app but Outlook on Windows reads it, and as Outlook does.
      const elsewhere = html
        .replaceAll(/<!--\[if mso \| IE\]>[^]*?<!\[endif\]-->/g, "")
        .replaceAll(/<!--\[if !mso \| IE\]><!-->|<!--<!\[endif\]-->/g, "");
      const outlook = html
        .replaceAll(/<!--\[if !mso \| IE\]><!-->[^]*?<!--<!\[endif\]-->/g, "")
        .replaceAll(/<!--\[if mso \| IE\]>|<!\[endif\]-->/g, "");
      for (const alt of pictures) {
        const table = pictureTable(elsewhere, alt);
        // As wide as its column, no wider, and no pixels on the table, its cell or the picture.
        expect(table).toMatch(/^<table[^>]*style="min-width:100%;max-width:100%;border-collapse/);
        expect(table).toMatch(/<img[^>]*style="min-width:100%;max-width:100%;[^"]*width:100%;/);
        expect(table).not.toMatch(/style="[^"]*width:\d+(\.\d+)?px/);
        // Outlook on Windows reads the table it always did, with the picture's whole pixels.
        const pixels = alt.endsWith("b") ? 217 : 211;
        expect(pictureTable(outlook, alt)).toMatch(
          new RegExp(
            `^<table[^>]*style="min-width:100%;max-width:100%;width:${String(pixels)}px;border-collapse:collapse;border-spacing:0px;"[^>]*>\\s*<tbody>\\s*<tr>\\s*<td>`,
          ),
        );
        expect(pictureTable(outlook, alt)).toContain(`width="${String(pixels)}"`);
      }
      // Each picture has one table open in each reading: the tags balance.
      for (const reading of [elsewhere, outlook]) {
        expect(count(reading, "<table")).toBe(count(reading, "</table>"));
      }
    });

    test("without a row look, columns compile as they did", async () => {
      const plain = await email([columns("el_row", [[text("el_l")], [text("el_r")]])], {
        "el_l.text": "<p>Left</p>",
        "el_r.text": "<p>Right</p>",
      });
      const empty = await email(
        [columns("el_row", [[text("el_l")], [text("el_r")]], { style: { row: {} } })],
        { "el_l.text": "<p>Left</p>", "el_r.text": "<p>Right</p>" },
      );
      expect(empty.html).toBe(plain.html);
      expect(plain.html).not.toContain("mj-wrapper");
    });
  });

  describe("columns fitted to their content (docs/adr/0108)", () => {
    test("the row is one centred table, a cell per column, as wide as what's in them, on every screen and in Outlook", async () => {
      const { html } = await email([contactRow()], {
        "el_pin.alt": "Pin",
        "el_where.text": "<p>240 E Illinois St, Chicago, IL 60601</p>",
      });
      const table = fittedTable(html);
      expect(table).toMatch(/^<table align="center"[^>]*style="margin:0 auto;">/);
      // Two cells, beside each other, centred on the line by the words' middle.
      expect(table.match(/<td style="vertical-align:middle;padding:0;">/g)).toHaveLength(2);
      expect(table).toContain("240 E Illinois St, Chicago, IL 60601");
      // No share of the row, no stacking on phones, no width class for the media query.
      expect(table).not.toMatch(/mj-column-per-|width:50%/);
      // Nothing only for Outlook in it: the table is what Outlook reads too.
      expect(table).not.toContain("[if mso");
      expect(html).not.toContain("livery-fit");
      // A picture keeps its own width: it doesn't fill a column there.
      expect(table).toContain('width="24"');
      expect(table).not.toContain("min-width:100%");
    });

    test("it can't have widths as well", async () => {
      const { status, message } = await refusal([contactRow({ widths: [20, 80] })]);
      expect(status).toBe(400);
      expect(message).toContain("give it widths or fit, not both");
    });
  });

  describe("a Box's rounded corners", () => {
    const fullButton = {
      id: "el_go",
      type: "button",
      url: "https://harbour.example",
      style: { fullWidth: true, buttonColor: "#0f766e", borderRadius: 0, padding: "0" },
    };
    const edgePicture = {
      id: "el_pic",
      type: "image",
      src: "https://cdn.harbour.example/sea.jpg",
      style: { padding: "0" },
    };
    const texts = { "el_go.label": "Book now", "el_pic.alt": "The sea" };

    test("clip what the Box holds to them, so a full-width button or edgePicture at its edge is rounded too", async () => {
      const { html } = await email(
        [
          box("el_box", [fullButton, edgePicture], {
            style: { backgroundColor: "#f1f5f9", borderRadius: 16 },
          }),
        ],
        texts,
      );

      expect(boxCell(html, "Book now")).toContain("border-radius:16px;overflow:hidden;");
      expect(boxCell(html, "Book now")).not.toContain("livery-clip");
      expect(boxCell(html, "Book now")).toContain("overflow:hidden;");
      expect(boxCell(html, 'alt="The sea"')).toContain("overflow:hidden;");
    });

    test("of a Box holding columns clip each of its rows", async () => {
      const { html } = await email(
        [
          box("el_box", [columns("el_row", [[fullButton], [edgePicture]])], {
            style: { backgroundColor: "#f1f5f9", borderRadius: 16 },
          }),
        ],
        texts,
      );

      const row = fromLastSection(html.slice(0, html.indexOf("Book now")));
      expect(row).toMatch(/^<div style="[^"]*border-radius:16px;overflow:hidden;"/);
    });

    test("a Box with square corners clips nothing: it compiles as it did", async () => {
      const { html } = await email(
        [box("el_box", [fullButton, edgePicture], { style: { backgroundColor: "#f1f5f9" } })],
        texts,
      );

      expect(html).not.toContain("overflow:hidden");
      expect(html).not.toContain("livery-clip");
    });
  });

  describe("a band at the card's top or bottom (docs/adr/0110)", () => {
    const texts = {
      "el_name.text": "<p>Stayline</p>",
      "el_mid.text": "<p>Your stay is booked</p>",
      "el_legal.text": "<p>Stayline Ltd</p>",
      "el_x.text": "<p>Unsubscribe</p>",
    };

    test("a Box with a colour starting the card reaches its top edge, and one ending it its bottom edge", async () => {
      const { html } = await email([header(), text("el_mid"), footer()], texts, {
        cardRadius: "12",
      });
      expect(cardPadding(html)).toEqual(["0 0", "0 0", "0 0"]);
      // The card's corners stay on the bands that have its edges.
      expect(html).toContain("border-radius:12px 12px 0 0");
      expect(html).toContain("border-radius:0 0 12px 12px");
    });

    test("the card keeps its padding above and below a block that isn't a band", async () => {
      const { html } = await email([text("el_mid"), footer()], texts);
      expect(cardPadding(html)).toEqual(["20 0", "0 0"]);
      const { html: reversed } = await email([header(), text("el_mid")], texts);
      expect(cardPadding(reversed)).toEqual(["0 0", "0 20"]);
    });

    test("a Box inset by a margin, with no colour, or with a picture keeps the card's padding", async () => {
      for (const style of [
        { backgroundColor: "#445559", margin: 20 },
        { padding: "8px" },
        { backgroundColor: "#445559", backgroundImage: "https://cdn.harbour.example/sea.jpg" },
      ]) {
        const { html } = await email([header(style)], texts);
        // A picture's section is written with its own tags: its padding is the card's whole.
        expect(html).toContain("padding:20px 0;");
        expect(html).not.toContain("padding-top:0px");
        expect(html).not.toContain("padding-bottom:0px");
      }
    });

    test("a band holding columns, and columns with a row colour, reach the edge too", async () => {
      const row = columns("el_row", [[text("el_legal")], [text("el_x")]]);
      const held = await email([text("el_mid"), footer([row])], texts);
      // The card's last section is the band's wrapper, with no padding under it.
      expect(cardPadding(held.html)[1]).toBe("0 0");
      const striped = await email(
        [
          columns("el_row", [[text("el_legal")], [text("el_x")]], {
            style: { row: { backgroundColor: "#f5eee6" } },
          }),
          text("el_mid"),
        ],
        texts,
      );
      expect(cardPadding(striped.html)[0]).toBe("0 0");
    });

    test("next to a Box outside the card, a band reaches the edge the card has there", async () => {
      const { html } = await email(
        [text("el_mid"), footer(), box("el_out", [text("el_x")], { outside: true })],
        texts,
      );
      expect(cardPadding(html)[1]).toBe("0 0");
    });
  });
});
