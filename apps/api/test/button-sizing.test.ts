/**
 * A button's sizing (docs/adr/0096): as wide as its label, its column, or a number of pixels that
 * a narrower column cuts down; and a font of its own. Each on the default Layout, as the SDK
 * renders it.
 */
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi } from "./harness.ts";

const template = "booking.confirmed";
const designPath = `/v1/templates/${template}/body-design`;
const slotPath = (slot: string) => `/v1/templates/${template}/slots/${slot}/en-US`;
const schema = { type: "object", properties: { firstName: { type: "string" } } };
const sample = { firstName: "Ada" };

async function ok(response: Promise<Response>): Promise<Response> {
  const settled = await response;
  if (settled.status >= 300) throw new Error(`${settled.status}: ${await settled.text()}`);
  return settled;
}

const button = (style?: object) => ({
  id: "el_b",
  type: "button",
  url: "https://harbour.example/booking",
  ...(style && { style }),
});

/** In `html`, the button's own table: from its tag to the end of its link. */
function buttonTable(html: string): string {
  const at = html.indexOf("View booking");
  return html.slice(html.lastIndexOf("<table", at), at);
}

/** The `style` of the first `tag` in `html`. */
function styleOf(html: string, tag: string): string {
  return new RegExp(`<${tag}\\b[^>]*style="([^"]*)"`).exec(html)?.[1] ?? "";
}

describe("a button's sizing", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /** The email the SDK renders with one button of this style, published. */
  async function email(style?: object): Promise<string> {
    const workspace = await api.createWorkspace("Harbour");
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(workspace.put(designPath, { design: { version: 1, elements: [button(style)] } }));
    await ok(workspace.put(slotPath("el_b.label"), { value: "View booking" }));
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

  async function refusal(style: object): Promise<number> {
    const workspace = await api.createWorkspace("Harbour");
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    const response = await workspace.put(designPath, {
      design: { version: 1, elements: [button(style)] },
    });
    return response.status;
  }

  test("with no sizing of its own it's as wide as its label", async () => {
    const table = buttonTable(await email());
    expect(styleOf(table, "table")).toBe("border-collapse:separate;line-height:100%;");
    const link = styleOf(table, "a");
    expect(link).toContain("display:inline-block;");
    expect(link).not.toMatch(/(^|;)width:/);
    expect(link).toContain("padding:10px 25px;");
  });

  test("full width, it's as wide as its column", async () => {
    const table = buttonTable(await email({ fullWidth: true }));
    expect(styleOf(table, "table")).toBe("border-collapse:separate;width:100%;line-height:100%;");
  });

  test("with a width it's that many pixels, border and all, and never wider than its column", async () => {
    const html = await email({ width: 240, borderWidth: 2 });
    const table = buttonTable(html);
    // Outlook on Windows reads its own table, with the pixels; every other mail app the other.
    const outlook = html.lastIndexOf("<!--[if mso | IE]><table", html.indexOf("View booking"));
    expect(html.slice(outlook)).toMatch(
      /<!--\[if mso \| IE\]><table[^>]*style="border-collapse:separate;width:240px;line-height:100%;"[^>]*><!\[endif\]--><!--\[if !mso \| IE\]><!--><table[^>]*style="border-collapse:separate;width:100%;max-width:240px;line-height:100%;"[^>]*><!--<!\[endif\]-->/,
    );
    // Its link fills it, whatever the column leaves of those pixels.
    const link = styleOf(table, "a");
    expect(link).toContain("display:block;");
    expect(link).not.toMatch(/(^|;)width:/);
    expect(link).toContain("padding:10px 25px;");
  });

  test("full width wins over a width in pixels", async () => {
    const table = buttonTable(await email({ fullWidth: true, width: 240 }));
    expect(styleOf(table, "table")).toBe("border-collapse:separate;width:100%;line-height:100%;");
  });

  test("its label is in the Theme's font, or in a font of its own", async () => {
    expect(styleOf(buttonTable(await email()), "a")).toContain(
      "font-family:Helvetica, Arial, sans-serif;",
    );
    const own = buttonTable(await email({ fontFamily: "Georgia, 'Times New Roman', serif" }));
    expect(styleOf(own, "a")).toContain("font-family:Georgia, 'Times New Roman', serif;");
  });

  test("a width is whole pixels, from 1 to the widest an email can be", async () => {
    expect(await refusal({ width: 0 })).toBe(400);
    expect(await refusal({ width: 801 })).toBe(400);
    expect(await refusal({ width: 120.5 })).toBe(400);
    expect(await refusal({ width: "100%" })).toBe(400);
    expect(await refusal({ width: 800 })).toBeLessThan(300);
  });
});
