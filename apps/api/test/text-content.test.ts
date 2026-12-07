/**
 * A Text's content and what the editor can show of it (docs/adr/0098): writing a Text's Element
 * Slot with something the editor can't show (a size, a font, a table, a Liquid tag) is stored as
 * written, and the response warns the caller (a script, the CLI, an assistant over MCP) that a
 * person editing it in the editor loses that. What the editor can show comes with no warning.
 */
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const template = "booking.confirmed";
const slotPath = (slot: string) => `/v1/templates/${template}/slots/${slot}/en-US`;

describe("a Text's content the editor can't show", () => {
  let api: TestApi;
  let workspace: WorkspaceSession;
  beforeAll(async () => {
    api = await createTestApi();
    workspace = await api.createWorkspace("Brightline");
    await workspace.put(`/v1/templates/${template}`, {
      schema: { type: "object", properties: { firstName: { type: "string" } } },
      sample: { firstName: "Ada" },
    });
    await workspace.put(`/v1/templates/${template}/body-design`, {
      design: { version: 1, elements: [{ id: "el_text", type: "text" }] },
    });
  });
  afterAll(() => api.close());

  async function write(value: string, slot = "el_text.text") {
    const response = await workspace.put(slotPath(slot), { value });
    expect(response.status).toBe(200);
    return (await response.json()) as {
      value: string;
      warnings?: { code: string; message: string }[];
    };
  }

  test("what the editor writes, in any order of its marks, comes back with no warning", async () => {
    for (const value of [
      '<p>Trouble viewing this email? <a href="https://example.com/view"><span style="color: #363636"><u>Click here</u></span></a> to view in browser.</p>',
      '<p><u><a href="https://example.com"><b>Book</b></a></u> &nbsp; <span style="color:#fff"><a href="https://example.com"><i>Deals</i></a></span></p>',
      '<h1 style="text-align: center">Hi {{ firstName }}</h1><ul><li>One</li><li><p>Two</p></li></ul><p>Line<br>break</p>',
      "Hi {{ firstName }}",
    ]) {
      const written = await write(value);
      expect(written.value).toBe(value);
      expect(written.warnings).toBeUndefined();
    }
  });

  test("a size, a Liquid tag or a picture is stored as written, with a warning that names it", async () => {
    const sized = '<p>Small <span style="font-size: 0.7em">print</span></p>';
    const written = await write(sized);
    expect(written.value).toBe(sized);
    expect(written.warnings).toEqual([
      { code: "text_not_editable", message: expect.stringContaining("styles other than a colour") },
    ]);

    const rules = await write("<p>{% if firstName %}Hi{% endif %}</p>");
    expect(rules.warnings?.[0]?.message).toContain("Liquid tags");

    const picture = await write('<p><img src="https://cdn.example/a.png" alt=""> Hi</p>');
    expect(picture.warnings?.[0]?.message).toContain("an image");

    const slots = (await (await workspace.get(`/v1/templates/${template}/slots`)).json()) as {
      locales: Record<string, Record<string, { value: string }>>;
    };
    expect(slots.locales["en-US"]?.["el_text.text"]?.value).toBe(
      '<p><img src="https://cdn.example/a.png" alt=""> Hi</p>',
    );
  });

  test("a Slot that isn't a Text's is never warned about", async () => {
    const subject = await write('<span style="font-size: 30px">Hi</span>', "subject");
    expect(subject.warnings).toBeUndefined();
  });
});
