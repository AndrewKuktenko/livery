/**
 * How big an email is, and what a publish says of it (ADR 0094). The compiled HTML carries none
 * of the bytes MJML writes only for people reading its source, and an email Gmail would cut off
 * publishes with a warning that says so.
 */
import type { VersionCheck } from "@livery/contract";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const template = "booking.confirmed";
const slotPath = (slot: string) => `/v1/templates/${template}/slots/${slot}/en-US`;

async function ok(response: Promise<Response>): Promise<Response> {
  const settled = await response;
  if (settled.status >= 300) throw new Error(`${settled.status}: ${await settled.text()}`);
  return settled;
}

/** The email's preview: its HTML and checks. */
async function preview(workspace: WorkspaceSession): Promise<{
  html: string;
  checks: VersionCheck[];
}> {
  const response = await ok(workspace.owner.post("/v1/preview", { template }));
  return (await response.json()) as { html: string; checks: VersionCheck[] };
}

/** A row of two pictures with a line under each, in a Box: what a marketing email repeats. */
const row = (n: number) => ({
  id: `el_box${n}`,
  type: "section",
  style: { backgroundColor: "#f6f7f9", padding: "12px" },
  children: [
    {
      id: `el_cols${n}`,
      type: "columns",
      children: [
        [
          { id: `el_a${n}`, type: "image", src: "https://cdn.harbour.example/a.png" },
          { id: `el_at${n}`, type: "text" },
        ],
        [
          { id: `el_b${n}`, type: "image", src: "https://cdn.harbour.example/b.png" },
          { id: `el_bt${n}`, type: "text" },
        ],
      ],
    },
  ],
});
const rowTexts = (n: number) => ({
  [`el_a${n}.alt`]: "A",
  [`el_at${n}.text`]: "<p>One</p>",
  [`el_b${n}.alt`]: "B",
  [`el_bt${n}.text`]: "<p>Two</p>",
});

describe("an email's size", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /** A Workspace with one Template whose design is `elements`, with Element Slots `texts`. */
  async function designed(
    elements: unknown[],
    texts: Record<string, string> = {},
    layout?: string,
  ): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Harbour");
    if (layout !== undefined) await ok(workspace.put("/v1/layout", { mjml: layout }));
    await ok(
      workspace.put(`/v1/templates/${template}`, {
        schema: { type: "object", properties: {} },
        sample: {},
      }),
    );
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(
      workspace.put(`/v1/templates/${template}/body-design`, { design: { version: 1, elements } }),
    );
    for (const [slot, value] of Object.entries(texts)) {
      await ok(workspace.put(slotPath(slot), { value }));
    }
    return workspace;
  }

  describe("the compiled HTML", () => {
    test("has no indentation, blank lines, spaces before a tag's end or empty style attributes", async () => {
      const workspace = await designed(
        [row(1), { id: "el_go", type: "button", url: "https://harbour.example" }],
        {
          ...rowTexts(1),
          "el_go.label": "Go",
        },
      );

      const { html } = await preview(workspace);

      expect(html.split("\n").filter((line) => /^\s|^$|\s$/.test(line))).toEqual([]);
      expect(html).not.toMatch(/\s>/);
      expect(html).not.toMatch(/<[a-z]+ {2}/);
      expect(html).not.toContain('style=""');
      expect(html).not.toContain('class=""');
    });

    test("has no line longer than mail servers take (998 characters)", async () => {
      const workspace = await designed([row(1), row(2), row(3)], {
        ...rowTexts(1),
        ...rowTexts(2),
        ...rowTexts(3),
      });

      const { html } = await preview(workspace);

      expect(Math.max(...html.split("\n").map((line) => line.length))).toBeLessThan(998);
    });

    test("keeps what the text itself says as written, spaces and line breaks too", async () => {
      const written = "<p>Dear   guest,\n    welcome  </p>\n\n<p >Bye</p>";
      const workspace = await designed([{ id: "el_hi", type: "text" }], { "el_hi.text": written });

      expect((await preview(workspace)).html).toContain(written);
    });

    test("is left as MJML wrote it where the Layout keeps spaces as written (<pre>)", async () => {
      const layout = `<mjml><mj-body><mj-section><mj-column><mj-text><pre>
    room   101
    room   204</pre></mj-text><mj-text>{{ slot.body }}</mj-text></mj-column></mj-section></mj-body></mjml>`;
      const workspace = await designed(
        [{ id: "el_hi", type: "text" }],
        { "el_hi.text": "Hi" },
        layout,
      );

      expect((await preview(workspace)).html).toContain(
        "<pre>\n    room   101\n    room   204</pre>",
      );
    });
  });
});
