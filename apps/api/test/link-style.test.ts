/**
 * The Brand's link style (docs/adr/0095): the colour of a Text's links (`linkColor`, the Brand's
 * Primary until set) and whether they're underlined (`linkUnderline`, on until set "off"), and a
 * Text's own choice of underline (`linkUnderline` in its style). A link whose words have a colour
 * is that colour. A Button is never a Text's link. Left alone, an email is as it was.
 */
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const template = "booking.confirmed";
const designPath = `/v1/templates/${template}/body-design`;
const slotPath = (slot: string) => `/v1/templates/${template}/slots/${slot}/en-US`;
const schema = { type: "object", properties: { firstName: { type: "string" } } };
const sample = { firstName: "Ada" };

const LINKS =
  '<p><a href="https://stayline.example/a">Plain</a> and <a href="https://stayline.example/b"><span style="color: #00aa00">green</span></a></p>';

const text = (style?: object) => ({ id: "el_t", type: "text", ...(style && { style }) });
const button = { id: "el_b", type: "button", url: "https://stayline.example/book" };

async function ok(response: Promise<Response>): Promise<Response> {
  const settled = await response;
  if (settled.status >= 300) throw new Error(`${settled.status}: ${await settled.text()}`);
  return settled;
}

describe("the Theme's link style", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /** The email the SDK renders once `elements` and `theme` are published. */
  async function email(
    elements: unknown[],
    texts: Record<string, string>,
    theme: Record<string, string> = {},
  ): Promise<string> {
    const workspace: WorkspaceSession = await api.createWorkspace("Harbour");
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(workspace.put(designPath, { design: { version: 1, elements } }));
    for (const [slot, value] of Object.entries(texts)) {
      await ok(workspace.put(slotPath(slot), { value }));
    }
    for (const [field, value] of Object.entries(theme)) {
      await ok(workspace.put(`/v1/theme/${field}`, { value }));
    }
    await ok(workspace.owner.post("/v1/publish"));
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

  test("left alone, a Text's links are as written", async () => {
    const html = await email([text()], { "el_t.text": LINKS });
    expect(html).toContain(
      '<a href="https://stayline.example/a">Plain</a> and <a href="https://stayline.example/b" style="color:#00aa00">',
    );
  });

  test("a link colour colours a Text's links whose words have none; a Button keeps the Primary", async () => {
    const html = await email(
      [text(), button],
      { "el_t.text": LINKS, "el_b.label": "Book" },
      { linkColor: "#cc0000", primaryColor: "#0a7d5c" },
    );
    expect(html).toContain('<a href="https://stayline.example/a" style="color:#cc0000">Plain</a>');
    expect(html).toContain('<a href="https://stayline.example/b" style="color:#00aa00">');
    expect(html).toMatch(/background:#0a7d5c/);
  });

  test("underline off: a Text's links aren't underlined, unless the Text says so", async () => {
    const off = await email([text()], { "el_t.text": LINKS }, { linkUnderline: "off" });
    expect(off).toContain(
      '<a href="https://stayline.example/a" style="text-decoration:none">Plain</a>',
    );
    expect(off).toContain(
      '<a href="https://stayline.example/b" style="color:#00aa00;text-decoration:none">',
    );

    const own = await email(
      [text({ linkUnderline: true })],
      { "el_t.text": LINKS },
      {
        linkUnderline: "off",
      },
    );
    expect(own).toContain('<a href="https://stayline.example/a">Plain</a>');
  });

  test("a Text can take its links' underline away while the Theme keeps it", async () => {
    const html = await email([text({ linkUnderline: false })], { "el_t.text": LINKS });
    expect(html).toContain(
      '<a href="https://stayline.example/a" style="text-decoration:none">Plain</a>',
    );
  });

  test("a link whose address holds a detail is styled like any other link", async () => {
    const html = await email(
      [text()],
      {
        "el_t.text":
          '<p><a href="https://stayline.example/u/{{ firstName }}">Unsubscribe</a> or <a href="https://stayline.example/p/{{ firstName }}"><span style="color: #00aa00">Preferences</span></a></p>',
      },
      { linkColor: "#cc0000", linkUnderline: "off" },
    );
    expect(html).toContain(
      '<a href="https://stayline.example/u/Ada" style="color:#cc0000;text-decoration:none">Unsubscribe</a>',
    );
    expect(html).toContain(
      '<a href="https://stayline.example/p/Ada" style="color:#00aa00;text-decoration:none">',
    );
  });

  test("a link whose Liquid writes part of the tag itself stays as written", async () => {
    const html = await email(
      [text()],
      {
        "el_t.text":
          '<p><a href="https://stayline.example/a" {% if firstName %}title="{{ firstName }}"{% endif %}>Plain</a></p>',
      },
      { linkColor: "#cc0000" },
    );
    expect(html).toContain('<a href="https://stayline.example/a" title="Ada">Plain</a>');
  });

  test("an underline that isn't on or off, or a colour emails can't use, is refused", async () => {
    const workspace = await api.createWorkspace("Harbour");
    expect((await workspace.put("/v1/theme/linkUnderline", { value: "maybe" })).status).toBe(400);
    expect((await workspace.put("/v1/theme/linkColor", { value: "oklch(1 0 0)" })).status).toBe(
      400,
    );
    expect((await workspace.put("/v1/theme/linkUnderline", { value: "off" })).status).toBe(200);
  });
});
