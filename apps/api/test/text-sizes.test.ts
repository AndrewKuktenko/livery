/**
 * A size on some of a Text's words (docs/adr/0101): the formatting bar writes it as
 * `<span style="font-size: 28px">`, whole pixels within a Text's limits. The editor reads it back
 * as it wrote it, so the API never warns about it; the email sends it inline with a line height
 * that holds it, and the plain-text part is only the words.
 */
import { readText } from "@livery/contract";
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

describe("a size on some of a Text's words", () => {
  let api: TestApi;
  let workspace: WorkspaceSession;
  beforeAll(async () => {
    api = await createTestApi();
    workspace = await api.createWorkspace("Harbour");
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(
      workspace.put(`/v1/templates/${template}/body-design`, {
        design: { version: 1, elements: [{ id: "el_hi", type: "text" }] },
      }),
    );
  });
  afterAll(() => api.close());

  async function write(value: string) {
    const response = await ok(workspace.put(slotPath("el_hi.text"), { value }));
    return (await response.json()) as { value: string; warnings?: unknown[] };
  }

  async function sent(): Promise<{ html: string; text: string }> {
    await ok(workspace.owner.post("/v1/publish"));
    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      return await livery.render({ template, data: sample });
    } finally {
      livery.close();
    }
  }

  test("the editor's form reads back letter for letter, and the API doesn't warn about it", async () => {
    for (const value of [
      '<p>Hi <span style="font-size: 28px">{{ firstName }}</span>, welcome</p>',
      '<p><a href="https://example.com"><span style="color: #c2410c"><span style="font-size: 20px"><strong>Book</strong></span></span></a> now</p>',
      '<h2><span style="font-size: 8px">Tiny</span> and <span style="font-size: 72px">huge</span></h2>',
    ]) {
      expect(readText(value)).toEqual({ kept: value, lost: [] });
      const written = await write(value);
      expect(written.value).toBe(value);
      expect(written.warnings).toBeUndefined();
    }
  });

  test("a size written another way is read in the editor's form; one it can't keep is lost", () => {
    // As the editor's rich text writes it, one span with both: the editor stores its own form.
    expect(readText('<p><span style="color: #C2410C; font-size: 28px">Big</span></p>').kept).toBe(
      '<p><span style="color: #c2410c"><span style="font-size: 28px">Big</span></span></p>',
    );
    expect(readText('<p style="font-size:20px">All of it</p>').kept).toBe(
      '<p><span style="font-size: 20px">All of it</span></p>',
    );
    for (const size of ["1.5em", "14pt", "13.5px", "7px", "73px", "large"]) {
      const read = readText(`<p><span style="font-size: ${size}">Odd</span></p>`);
      expect(read).toEqual({ kept: "<p>Odd</p>", lost: ["styles"] });
    }
  });

  test("a size the editor can't keep still warns", async () => {
    const written = await write('<p><span style="font-size: 1.5em">Odd</span></p>');
    expect(written.warnings).toEqual([
      { code: "text_not_editable", message: expect.stringContaining("a size in whole pixels") },
    ]);
  });

  test("the email sends the size inline, with a line height that holds it; the text part is the words", async () => {
    await write(
      '<p>Hi <span style="font-size: 28px">{{ firstName }}</span>, your <span style="color: #c2410c"><span style="font-size: 14px">room</span></span> is ready</p>',
    );
    const { html, text } = await sent();
    // With its size on phones (docs/adr/0104).
    expect(html).toContain(
      'Hi <span class="lv-p-w24" style="font-size: 28px; line-height: 35px">Ada</span>, your',
    );
    expect(html).toContain(
      '<span style="color: #c2410c"><span style="font-size: 14px; line-height: 17.5px">room</span></span> is ready',
    );
    // The Text's own line height stays as the Layout gives it.
    expect(html).toMatch(/font-size:16px;line-height:24px;[^>]*>\s*<p>Hi <span/);
    expect(text).toContain("Hi Ada, your room is ready");
    expect(text).not.toContain("font-size");
  });
});
