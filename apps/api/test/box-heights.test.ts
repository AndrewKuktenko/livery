/**
 * A Box's height and where its content sits in it (docs/adr/0102): a banner of a set height with
 * its words in the middle, with no Spacers. MJML's columns have no height, so the cell that draws
 * the Box takes it, as a style and as the attribute classic Outlook reads, with the content
 * position as its vertical alignment. A cell's height is the least it can be: longer words grow
 * the Box. A Box with no height is as it was, byte for byte.
 */
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const template = "booking.confirmed";
const slotPath = (slot: string) => `/v1/templates/${template}/slots/${slot}/en-US`;
const designPath = `/v1/templates/${template}/body-design`;
const schema = { type: "object", properties: { firstName: { type: "string" } } };
const sample = { firstName: "Ada" };
const PICTURE = "https://cdn.harbour.example/banner.jpg";

async function ok(response: Promise<Response>): Promise<Response> {
  const settled = await response;
  if (settled.status >= 300) throw new Error(`${settled.status}: ${await settled.text()}`);
  return settled;
}

/** A Box of `style` holding one Text. */
function banner(style: object) {
  return [
    {
      id: "el_banner",
      type: "section",
      style,
      children: [{ id: "el_words", type: "text" }],
    },
  ];
}

describe("a Box's height and content position", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /** A Workspace whose email is `elements`, published, and the email it sends. */
  async function sent(elements: unknown[]): Promise<{ html: string; workspace: WorkspaceSession }> {
    const workspace = await api.createWorkspace("Harbour");
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(workspace.put(designPath, { design: { version: 1, elements } }));
    await ok(workspace.put(slotPath("el_words.text"), { value: "<p>Summer at the Harbour</p>" }));
    await ok(workspace.owner.post("/v1/publish"));
    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      return { html: (await livery.render({ template, data: sample })).html, workspace };
    } finally {
      livery.close();
    }
  }

  test("a Box 300 px tall with its words in the middle: the cell that draws it is that tall, aligned middle", async () => {
    const { html } = await sent(
      banner({
        backgroundImage: PICTURE,
        backgroundColor: "#1f2937",
        padding: "24px",
        height: 300,
        verticalAlign: "middle",
      }),
    );
    // The cell around its words, aligned in the middle: 300 px from edge to edge, its 24 px of
    // padding above and below inside that (the attribute for classic Outlook too).
    expect(html).toMatch(
      /<td height="252" style="height:252px;vertical-align:middle;padding:24px;">[\s\S]*Summer at the Harbour/,
    );
    // A border is inside the height too.
    const framed = (
      await sent(
        banner({ backgroundColor: "#e2e8f0", padding: "10px 0 30px", borderWidth: 2, height: 300 }),
      )
    ).html;
    expect(framed).toMatch(/<td height="256" style="height:256px;[^"]*padding:10px 0px 30px;">/);
    // The picture is on the section around it, which grows with it (and Outlook's VML with it).
    expect(html).toContain(`url('${PICTURE}')`);
    expect(html).toMatch(/<v:textbox style="mso-fit-shape-to-text:true"/);
    // The marks it was found by are gone.
    expect(html).not.toContain("livery-height");
  });

  test("bottom and top put the words there; rounded corners still clip", async () => {
    const bottom = (
      await sent(
        banner({
          backgroundColor: "#e2e8f0",
          height: 200,
          verticalAlign: "bottom",
          borderRadius: 16,
        }),
      )
    ).html;
    expect(bottom).toMatch(
      /<td height="200" style="height:200px;background-color:#e2e8f0;border-radius:16px;vertical-align:bottom;border-collapse:separate;padding:0px;">/,
    );
    expect(bottom).toContain("border-radius:16px;overflow:hidden");
    expect(bottom).not.toMatch(/livery-(height|clip)/);

    const top = (await sent(banner({ backgroundColor: "#e2e8f0", height: 120 }))).html;
    expect(top).toMatch(
      /<td height="120" style="height:120px;background-color:#e2e8f0;vertical-align:top;padding:0px;">/,
    );
  });

  test("with no height, a Box is as it was", async () => {
    const { html } = await sent(banner({ backgroundColor: "#e2e8f0", padding: "16px" }));
    expect(html).not.toContain('height="');
    expect(html).toMatch(/<td style="background-color:#e2e8f0;vertical-align:top;padding:16px;">/);
  });

  test("a height is refused outside its limits and on a row's look", async () => {
    const workspace = await api.createWorkspace("Harbour");
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    for (const height of [39, 1001, 300.5]) {
      const refused = await workspace.put(designPath, {
        design: { version: 1, elements: banner({ height }) },
      });
      expect(refused.status).toBe(400);
    }
    const row = await workspace.put(designPath, {
      design: {
        version: 1,
        elements: [
          {
            id: "el_row",
            type: "columns",
            style: { row: { backgroundColor: "#e2e8f0", height: 300 } },
            children: [[], []],
          },
        ],
      },
    });
    expect(row.status).toBe(400);
  });
});
