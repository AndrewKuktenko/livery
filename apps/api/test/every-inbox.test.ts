/**
 * Works in every inbox (spec #50): publish warnings for what some inboxes cut, drop or lose in
 * dark mode. An email near Gmail's clipping size, an `html` Element using what mail apps
 * drop, and an uploaded image with see-through parts and nothing behind it. None of them fires on
 * the built-in Starters.
 */
import { BUILT_IN_STARTERS } from "@livery/compile";
import type { VersionCheck } from "@livery/contract";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";
import {
  OPAQUE_GIF,
  OPAQUE_PNG,
  OPAQUE_RGBA_PNG,
  PALETTE_PNG,
  TRANSPARENT_GIF,
  TRANSPARENT_PNG,
} from "./fixtures/images.ts";

const template = "booking.confirmed";
const schema = { type: "object", properties: { firstName: { type: "string" } } };
const sample = { firstName: "Ada" };
const slotPath = (slot: string) => `/v1/templates/${template}/slots/${slot}/en-US`;

/** The checks this ticket adds (and the size check's new warning). */
const INBOX_CHECKS: readonly VersionCheck["check"][] = [
  "size",
  "transparent_image",
  "html_support",
];

async function ok(response: Promise<Response>): Promise<Response> {
  const settled = await response;
  if (settled.status >= 300) throw new Error(`${settled.status}: ${await settled.text()}`);
  return settled;
}

/** Publishes, which must succeed (these are warnings), and returns the checks it carried. */
async function publishedChecks(workspace: WorkspaceSession): Promise<VersionCheck[]> {
  const response = await ok(workspace.owner.post("/v1/publish"));
  return ((await response.json()) as { checks: VersionCheck[] }).checks;
}

/** Uploads an image (`POST /v1/images`) and returns its URL. */
async function upload(workspace: WorkspaceSession, bytes: Uint8Array): Promise<string> {
  const form = new FormData();
  form.set("file", new File([bytes], "image", { type: "application/octet-stream" }));
  const response = await ok(
    workspace.fetch(new URL("/v1/images", BASE_URL), { method: "POST", body: form }),
  );
  return ((await response.json()) as { url: string }).url;
}

function inboxChecks(checks: VersionCheck[]): VersionCheck[] {
  return checks.filter((check) => INBOX_CHECKS.includes(check.check));
}

describe("works in every inbox", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /** A Workspace with one Template whose body is `body` (no design). */
  async function withBody(body: string): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Harbour");
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(workspace.put(slotPath("body"), { value: body }));
    return workspace;
  }

  test("an email near Gmail's clipping size publishes, with a warning", async () => {
    const paragraph = `<p>{{ firstName }} ${"lorem ipsum ".repeat(100)}</p>`;
    const workspace = await withBody(`{% for i in (1..75) limit: 75 %}${paragraph}{% endfor %}`);

    expect(inboxChecks(await publishedChecks(workspace))).toEqual([
      {
        check: "size",
        level: "warning",
        template,
        locale: "en-US",
        message: expect.stringMatching(
          /the email is long \(\d+ KB\): Gmail cuts emails off at about 102 KB/,
        ),
      },
    ]);
  });

  test("an email well under the clipping size has no size warning", async () => {
    const workspace = await withBody("<p>Hi {{ firstName }}</p>");
    expect(inboxChecks(await publishedChecks(workspace))).toEqual([]);
  });

  /** A Workspace with one Template whose design is `elements`, with Element Slots `texts`. */
  async function designed(
    elements: unknown[],
    texts: Record<string, string> = {},
  ): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Harbour");
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(
      workspace.put(`/v1/templates/${template}/body-design`, { design: { version: 1, elements } }),
    );
    for (const [slot, value] of Object.entries(texts)) {
      await ok(workspace.put(slotPath(slot), { value }));
    }
    return workspace;
  }

  describe("an html Element", () => {
    test("using what mail apps drop publishes, with one warning per thing dropped", async () => {
      const workspace = await designed([{ id: "el_raw", type: "html" }], {
        "el_raw.html": [
          "<style>.card { color: red; }</style>",
          '<div style="position: absolute; top: 0">Badge</div>',
          '<div style="display:flex">A</div><div style="display: inline-grid">B</div>',
          '<svg width="10" height="10"><circle r="4" /></svg>',
          '<form action="https://harbour.example/rsvp"><input name="yes"></form>',
          '<video src="https://harbour.example/tour.mp4"></video>',
          "<p>Hi {{ firstName }}</p>",
        ].join(""),
      });

      const checks = inboxChecks(await publishedChecks(workspace));

      expect(checks.every((check) => check.check === "html_support")).toBe(true);
      expect(checks.every((check) => check.level === "warning")).toBe(true);
      expect(checks.every((check) => check.template === template)).toBe(true);
      expect(checks.map((check) => check.message)).toEqual([
        expect.stringMatching(/Element "el_raw".*<style>/),
        expect.stringMatching(/Element "el_raw".*position/),
        expect.stringMatching(/Element "el_raw".*flex and grid/),
        expect.stringMatching(/Element "el_raw".*<svg>/),
        expect.stringMatching(/Element "el_raw".*forms/),
        expect.stringMatching(/Element "el_raw".*<video>/),
      ]);
    });

    test("of tables, inline styles and images has no warning", async () => {
      const workspace = await designed([{ id: "el_raw", type: "html" }], {
        "el_raw.html":
          '<table role="presentation" width="100%"><tr><td style="padding: 8px; display: block; text-align: center">' +
          '<img src="https://harbour.example/a.jpg" alt="Harbour" width="200">' +
          "<p>Hi {{ firstName }}, positioned for success.</p></td></tr></table>",
      });
      expect(inboxChecks(await publishedChecks(workspace))).toEqual([]);
    });
  });

  /** A Workspace whose one design is `elements`, every image in it `see-through`. */
  async function seeThrough(
    elements: (image: (id: string) => object) => unknown[],
    cardColor?: string,
  ): Promise<string[]> {
    const workspace = await api.createWorkspace("Behind");
    const src = await upload(workspace, TRANSPARENT_PNG);
    const ids: string[] = [];
    const image = (id: string) => {
      ids.push(id);
      return { id, type: "image", src };
    };
    const design = { version: 1, elements: elements(image) };
    await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(workspace.put(`/v1/templates/${template}/body-design`, { design }));
    for (const id of ids) await ok(workspace.put(slotPath(`${id}.alt`), { value: "Harbour" }));
    if (cardColor !== undefined) {
      await ok(workspace.put("/v1/theme/cardColor", { value: cardColor }));
    }
    return inboxChecks(await publishedChecks(workspace)).map((check) => check.element ?? "");
  }

  describe("an uploaded image with see-through parts", () => {
    test("as the logo, with no background colour, warns in the publish and the preview", async () => {
      const workspace = await designed(
        [
          { id: "el_logo", type: "logo" },
          { id: "el_hi", type: "text" },
        ],
        { "el_hi.text": "<p>Hi</p>" },
      );
      // A see-through card: nothing is behind the logo but the page.
      await ok(workspace.put("/v1/theme/cardColor", { value: "transparent" }));
      await ok(
        workspace.put("/v1/theme/logoUrl", { value: await upload(workspace, TRANSPARENT_PNG) }),
      );

      const warning = {
        check: "transparent_image",
        level: "warning",
        template,
        element: "el_logo",
        message: expect.stringMatching(/the logo \(Element "el_logo"\).*dark mode/),
      };
      const preview = await ok(workspace.owner.post("/v1/preview", { template }));
      const { checks } = (await preview.json()) as { checks: VersionCheck[] };
      expect(inboxChecks(checks)).toEqual([warning]);
      expect(inboxChecks(await publishedChecks(workspace))).toEqual([warning]);
    });

    test("on a background colour (its own, its section's or its columns') has no warning", async () => {
      const workspace = await api.createWorkspace("Backed");
      const logo = await upload(workspace, TRANSPARENT_PNG);
      const image = (id: string) => ({ id, type: "image", src: logo });
      const elements = [
        { id: "el_logo", type: "logo", style: { backgroundColor: "#ffffff" } },
        {
          id: "el_band",
          type: "section",
          style: { backgroundColor: "theme.primaryColor" },
          children: [image("el_insection")],
        },
        {
          id: "el_cols",
          type: "columns",
          style: { backgroundColor: "#f6f7f9" },
          children: [[image("el_left")], [image("el_right")]],
        },
      ];
      await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
      await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
      await ok(
        workspace.put(`/v1/templates/${template}/body-design`, {
          design: { version: 1, elements },
        }),
      );
      for (const id of ["el_insection", "el_left", "el_right"]) {
        await ok(workspace.put(slotPath(`${id}.alt`), { value: "Harbour" }));
      }
      await ok(workspace.put("/v1/theme/logoUrl", { value: logo }));

      expect(inboxChecks(await publishedChecks(workspace))).toEqual([]);
    });

    test("on the Theme's card, a row's look, a Box's colour or a Box outside the card has no warning", async () => {
      const flagged = await seeThrough((image) => [
        image("el_oncard"),
        {
          id: "el_row",
          type: "columns",
          style: { row: { backgroundColor: "#0f172a" } },
          children: [[image("el_onrow")], [image("el_onrow2")]],
        },
        {
          id: "el_out",
          type: "section",
          outside: true,
          style: { backgroundColor: "#fef3c7" },
          children: [
            image("el_outside"),
            { id: "el_cols", type: "columns", children: [[image("el_incol")], []] },
          ],
        },
      ]);

      expect(flagged).toEqual([]);
    });

    test("where only the page is behind it, or a colour that's see-through itself, it warns", async () => {
      const flagged = await seeThrough((image) => [
        image("el_oncard"),
        { id: "el_out", type: "section", outside: true, children: [image("el_onpage")] },
        {
          id: "el_glass",
          type: "section",
          outside: true,
          style: { backgroundColor: "#ffffff80" },
          children: [image("el_onglass")],
        },
      ]);

      // The card is the Brand's white: only what's outside it is on the page.
      expect(flagged).toEqual(["el_onpage", "el_onglass"]);
    });

    test("on a see-through card, the card doesn't count", async () => {
      const flagged = await seeThrough((image) => [image("el_oncard")], "rgba(255,255,255,0.5)");

      expect(flagged).toEqual(["el_oncard"]);
    });

    test("is found in RGBA and palette PNGs and in GIFs; solid images aren't flagged", async () => {
      const workspace = await api.createWorkspace("Kinds");
      const files = {
        el_rgba: TRANSPARENT_PNG,
        el_palette: PALETTE_PNG,
        el_gif: TRANSPARENT_GIF,
        el_solidrgba: OPAQUE_RGBA_PNG,
        el_rgb: OPAQUE_PNG,
        el_solidgif: OPAQUE_GIF,
      };
      const elements = [];
      for (const [id, bytes] of Object.entries(files)) {
        elements.push({ id, type: "image", src: await upload(workspace, bytes) });
      }
      await ok(workspace.put(`/v1/templates/${template}`, { schema, sample }));
      await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
      await ok(
        workspace.put(`/v1/templates/${template}/body-design`, {
          design: { version: 1, elements },
        }),
      );
      for (const id of Object.keys(files)) {
        await ok(workspace.put(slotPath(`${id}.alt`), { value: "A picture" }));
      }
      await ok(workspace.put("/v1/theme/cardColor", { value: "transparent" }));

      const flagged = inboxChecks(await publishedChecks(workspace)).map(
        (check) => /Element "(el_[a-z0-9]+)"/.exec(check.message)?.[1],
      );
      expect(flagged).toEqual(["el_rgba", "el_palette", "el_gif"]);
    });

    test("an image Livery doesn't host isn't fetched, so it isn't flagged", async () => {
      const workspace = await designed(
        [{ id: "el_photo", type: "image", src: "https://cdn.harbour.example/logo.png" }],
        { "el_photo.alt": "Harbour" },
      );
      expect(inboxChecks(await publishedChecks(workspace))).toEqual([]);
    });
  });

  test("no inbox warning fires on any built-in Starter", async () => {
    const workspace = await api.createWorkspace("Starters");
    // With a logo in the Brand, so the Starters' logos show.
    await ok(workspace.put("/v1/theme/logoUrl", { value: await upload(workspace, OPAQUE_PNG) }));
    for (const { id } of BUILT_IN_STARTERS) {
      await ok(
        workspace.owner.put(`/v1/templates/${id}`, {
          schema: { type: "object", properties: {} },
          sample: {},
          source: "editor",
          starter: id,
        }),
      );
    }
    // Blank's instruction text holds a publish back until it's replaced (`starter_text`).
    await ok(workspace.put("/v1/templates/blank/slots/subject/en-US", { value: "Our news" }));
    await ok(
      workspace.put("/v1/templates/blank/slots/el_text.text/en-US", { value: "<p>Hello.</p>" }),
    );
    expect(inboxChecks(await publishedChecks(workspace))).toEqual([]);
  });
});
