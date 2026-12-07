/**
 * Body designs as data (spec #27, "Body design model"): one draft per Template, the
 * Workspace's own. Every Workspace writes them: the designer is the only editor (ADR 0049).
 */
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const template = "booking.confirmed";
const designPath = `/v1/templates/${template}/body-design`;
const slotPath = (slot: string, locale = "en-US") =>
  `/v1/templates/${template}/slots/${slot}/${locale}`;

/** A heading, a button and a two-column row with an image beside a text. */
const design = {
  version: 1,
  elements: [
    { id: "el_heading", type: "text" },
    { id: "el_cta", type: "button", url: "https://stayline.example/bookings/{{ bookingId }}" },
    {
      id: "el_row",
      type: "columns",
      children: [
        [{ id: "el_photo", type: "image", src: "https://cdn.example/room.jpg" }],
        [{ id: "el_details", type: "text" }],
      ],
    },
  ],
};

async function ok(response: Promise<Response>): Promise<Response> {
  const settled = await response;
  expect(settled.status).toBeLessThan(300);
  return settled;
}

async function errorCode(response: Promise<Response>, status: number): Promise<string> {
  const settled = await response;
  expect(settled.status).toBe(status);
  return ((await settled.json()) as { error: { code: string } }).error.code;
}

/** The 400's message for writing `body` as the Workspace's design. */
async function refusal(workspace: WorkspaceSession, body: unknown): Promise<string> {
  const response = await workspace.put(designPath, body);
  expect(response.status).toBe(400);
  const { error } = (await response.json()) as { error: { code: string; message: string } };
  expect(error.code).toBe("invalid_request");
  return error.message;
}

/** A design of one text Element with this padding. */
function padded(padding: string) {
  return { design: { version: 1, elements: [{ id: "el_t", type: "text", style: { padding } }] } };
}

/** `count` text Elements. */
function texts(count: number) {
  return Array.from({ length: count }, (_, i) => ({ id: `el_t${i}`, type: "text" }));
}

/** A design of one empty conditional comparing `tier` with `equals`. */
function comparing(equals: unknown) {
  const condition = { variable: "tier", equals };
  return {
    design: {
      version: 1,
      elements: [{ id: "el_if", type: "conditional", condition, children: [] }],
    },
  };
}

/** Conditionals `levels` deep, the innermost holding one text. */
function nested(levels: number): unknown {
  return levels === 0
    ? { id: "el_leaf", type: "text" }
    : {
        id: `el_c${levels}`,
        type: "conditional",
        condition: { variable: "discount" },
        children: [nested(levels - 1)],
      };
}

/** A section Element holding `children`. */
function section(id: string, children: unknown[] = []) {
  return { id, type: "section", children };
}

/** A columns Element with these columns. */
function columns(id: string, children: unknown[][]) {
  return { id, type: "columns", children };
}

/** A conditional on `bookingId` holding `children`. */
function ifSet(id: string, children: unknown[]) {
  return { id, type: "conditional", condition: { variable: "bookingId" }, children };
}

/** A design write of one columns Element `el_row` with `count` empty columns and `props`. */
function row(props: object, count = 3) {
  return {
    design: {
      version: 1,
      elements: [
        {
          id: "el_row",
          type: "columns",
          children: Array.from({ length: count }, () => []),
          ...props,
        },
      ],
    },
  };
}

/** A design write of one social Element `el_social` with these icons and style. */
function social(items: unknown[], style?: object) {
  return {
    design: {
      version: 1,
      elements: [{ id: "el_social", type: "social", items, ...(style && { style }) }],
    },
  };
}

/** A design write of one repeat `el_each` over `nights`, with `props` and `children`. */
function repeat(props: object, children: unknown[] = []) {
  return {
    design: {
      version: 1,
      elements: [{ id: "el_each", type: "repeat", variable: "nights", children, ...props }],
    },
  };
}

/** A design write of one text Element in the font `fontFamily`. */
function font(fontFamily: string) {
  return {
    design: { version: 1, elements: [{ id: "el_t", type: "text", style: { fontFamily } }] },
  };
}

/** Each locale's resolved Slots, as `value (source)`. */
async function slotValues(workspace: WorkspaceSession) {
  const response = await ok(workspace.get(`/v1/templates/${template}/slots`));
  const { locales } = (await response.json()) as {
    locales: Record<string, Record<string, { value: string; source: string }>>;
  };
  return Object.fromEntries(
    Object.entries(locales).map(([locale, slots]) => [
      locale,
      Object.fromEntries(
        Object.entries(slots).map(([slot, { value, source }]) => [slot, `${value} (${source})`]),
      ),
    ]),
  );
}

describe("Body designs", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /** A Workspace with one Template and its classic subject and body. */
  async function platform(): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Stayline");
    await ok(
      workspace.put(`/v1/templates/${template}`, { schema: {}, sample: { bookingId: "B-1042" } }),
    );
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(workspace.put(slotPath("body"), { value: "<p>Classic body</p>" }));
    return workspace;
  }

  describe("writing", () => {
    test("a design is written and read back as a draft is written and read back as a draft", async () => {
      const workspace = await platform();

      const written = await ok(workspace.put(designPath, { design }));
      expect(await written.json()).toMatchObject({ template, design, state: "draft" });

      const read = await ok(workspace.get(designPath));
      expect(await read.json()).toEqual({ design, source: "workspace" });
    });
  });

  describe("reading and clearing", () => {
    test("with no design the Template's body is the classic Slot, and clearing goes back to it", async () => {
      const workspace = await platform();
      expect(await (await ok(workspace.get(designPath))).json()).toEqual({
        design: null,
        source: "default",
      });

      await ok(workspace.put(designPath, { design }));
      expect((await workspace.delete(designPath)).status).toBe(204);
      expect(await (await ok(workspace.get(designPath))).json()).toEqual({
        design: null,
        source: "default",
      });
      // Clearing with no design is fine too.
      expect((await workspace.delete(designPath)).status).toBe(204);
    });

    test("a missing Template answers 404", async () => {
      const workspace = await platform();
      const path = `/v1/templates/booking.missing/body-design`;
      expect(await errorCode(workspace.put(path, { design }), 404)).toBe("not_found");
      expect(await errorCode(workspace.get(path), 404)).toBe("not_found");
    });

    test("a write naming the design it replaces is refused with 409 conflict when another saved since", async () => {
      const workspace = await platform();
      await ok(workspace.put(designPath, { design, replaces: null }));
      const withoutCta = { ...design, elements: design.elements.slice(0, 1) };

      // Another tab still thinks the Workspace has no design.
      expect(
        await errorCode(workspace.put(designPath, { design: withoutCta, replaces: null }), 409),
      ).toBe("conflict");
      await ok(workspace.put(designPath, { design: withoutCta, replaces: design }));
      // Without `replaces`, a write goes ahead whatever is stored.
      await ok(workspace.put(designPath, { design }));
    });
  });

  describe("validation", () => {
    test("each Element type with its props is accepted", async () => {
      const workspace = await platform();
      const everyType = {
        version: 1,
        elements: [
          { id: "el_t", type: "text", style: { padding: "8px 16px", align: "center" } },
          {
            id: "el_b",
            type: "button",
            url: "https://stayline.example/{{ bookingId }}",
            style: { buttonColor: "#1a73e8", textColor: "#fff", borderRadius: 4 },
          },
          { id: "el_i", type: "image", src: "https://cdn.example/a.png", width: 300 },
          { id: "el_d", type: "divider", style: { color: "#dddddd", thickness: 2 } },
          { id: "el_s", type: "spacer", height: 24 },
          {
            id: "el_c",
            type: "columns",
            children: [
              [{ id: "el_l", type: "text" }],
              [],
              [{ id: "el_r", type: "spacer", height: 8 }],
            ],
          },
          {
            id: "el_if",
            type: "conditional",
            condition: { variable: "guest.tier", equals: "gold" },
            children: [{ id: "el_gold", type: "text" }],
          },
        ],
      };

      await ok(workspace.put(designPath, { design: everyType }));

      expect(await (await ok(workspace.get(designPath))).json()).toEqual({
        design: everyType,
        source: "workspace",
      });
    });

    test("a section with a background, corners, a border and padding holds Elements", async () => {
      const workspace = await platform();
      const hero = {
        version: 1,
        elements: [
          {
            id: "el_hero",
            type: "section",
            style: {
              padding: "48px 24px",
              backgroundColor: "#1f2937",
              backgroundImage: "https://cdn.example/buildings/{{ bookingId }}.jpg",
              backgroundSize: "contain",
              backgroundPosition: "top",
              borderRadius: 16,
              borderColor: "#e5e7eb",
              borderWidth: 1,
            },
            children: [
              {
                id: "el_name",
                type: "text",
                style: {
                  fontSize: 32,
                  fontWeight: 700,
                  lineHeight: 40,
                  letterSpacing: -0.5,
                  fontFamily: `"SF Pro Display", Arial, sans-serif`,
                },
              },
              {
                id: "el_if",
                type: "conditional",
                condition: { variable: "bookingId" },
                children: [{ id: "el_photo", type: "image", src: "https://cdn.example/a.png" }],
              },
            ],
          },
          {
            id: "el_round",
            type: "image",
            src: "https://cdn.example/b.png",
            style: { borderRadius: 12 },
          },
          { id: "el_empty", type: "section", children: [] },
        ],
      };

      await ok(workspace.put(designPath, { design: hero }));

      expect(await (await ok(workspace.get(designPath))).json()).toEqual({
        design: hero,
        source: "workspace",
      });
    });

    test("columns are 2 to 4, with widths in percent that add up to 100, one per column", async () => {
      const workspace = await platform();

      await ok(
        workspace.put(
          designPath,
          row({ widths: [25, 50, 25], keepSideBySide: true, style: { verticalAlign: "bottom" } }),
        ),
      );
      await ok(workspace.put(designPath, row({ widths: [10, 20, 30, 40] }, 4)));
      expect(await refusal(workspace, row({ widths: [25, 50, 20] }))).toBe(
        `Element "el_row"'s column widths add up to 95%: they must add up to 100%`,
      );
      expect(await refusal(workspace, row({ widths: [50, 50] }))).toBe(
        `Element "el_row" has 3 columns but 2 widths: give one width per column, or none for equal widths`,
      );
      expect(await refusal(workspace, row({ widths: [0, 50, 50] }))).toMatch(/at least 5/);
      expect(await refusal(workspace, row({}, 5))).toMatch(/at most 4/);
      expect(await refusal(workspace, row({ style: { verticalAlign: "center" } }))).toMatch(
        /top|middle|bottom/,
      );
    });

    test("a social row has 1 to 8 icons, each with a link; a custom or WhatsApp icon needs its image", async () => {
      const workspace = await platform();
      const facebook = { network: "facebook", href: "https://facebook.com/stayline" };

      await ok(
        workspace.put(
          designPath,
          social(
            [
              facebook,
              {
                network: "instagram",
                href: "https://instagram.com/stayline",
                src: "https://cdn.example/ig.png",
              },
              {
                network: "custom",
                href: "mailto:hi@stayline.example",
                src: "https://cdn.example/mail.png",
                alt: "Email us",
              },
            ],
            {
              iconSize: 24,
              align: "right",
              padding: "8px",
              iconPadding: 4,
              iconColor: "transparent",
            },
          ),
        ),
      );
      expect(await refusal(workspace, social([{ network: "facebook" }]))).toBe(
        "Each social icon needs a link (href)",
      );
      expect(
        await refusal(
          workspace,
          social([{ network: "custom", href: "https://stayline.example", alt: "Site" }]),
        ),
      ).toBe(`Element "el_social"'s icon 1 (custom) needs an icon image URL (src)`);
      expect(
        await refusal(workspace, social([{ network: "whatsapp", href: "https://wa.me/15550100" }])),
      ).toBe(`Element "el_social"'s icon 1 (whatsapp) needs an icon image URL (src)`);
      expect(
        await refusal(
          workspace,
          social([
            {
              network: "custom",
              href: "https://stayline.example",
              src: "https://cdn.example/a.png",
            },
          ]),
        ),
      ).toBe(`Element "el_social"'s icon 1 (custom) needs alt text (alt)`);
      expect(await refusal(workspace, social([]))).toMatch(/at least 1/);
      expect(await refusal(workspace, social(Array.from({ length: 9 }, () => facebook)))).toMatch(
        /at most 8/,
      );
      expect(await refusal(workspace, social([facebook], { iconSize: 80 }))).toMatch(/64/);
      expect(await refusal(workspace, social([{ ...facebook, network: "myspace" }]))).toMatch(
        /facebook/,
      );
    });

    test("a repeat names a variable, its item and a limit of at most 100, and holds what a conditional can", async () => {
      const workspace = await platform();

      await ok(
        workspace.put(
          designPath,
          repeat({ as: "night", limit: 100 }, [
            columns("el_row", [[{ id: "el_t", type: "text" }], []]),
            section("el_box", [
              { id: "el_s", type: "social", items: [{ network: "x", href: "https://x.com/a" }] },
            ]),
          ]),
        ),
      );
      await ok(workspace.put(designPath, repeat({})));
      expect(await refusal(workspace, repeat({ limit: 101 }))).toBe(
        "A repeat shows its Elements at most 100 times",
      );
      expect(await refusal(workspace, repeat({ limit: 0 }))).toBe(
        "A repeat shows its Elements at least once",
      );
      expect(await refusal(workspace, repeat({ as: "1st" }))).toMatch(
        /^Name the item with letters/,
      );
      expect(await refusal(workspace, repeat({ variable: "nights | size" }))).toMatch(
        /variable path like guest.firstName/,
      );
      expect(
        await refusal(workspace, repeat({}, [columns("el_a", [[columns("el_b", [[], []])], []])])),
      ).toBe(`Element "el_b" is a columns Element inside columns: email can't nest columns`);
    });

    test("email can't nest sections: no section in columns or a section, though a section holds columns", async () => {
      const workspace = await platform();

      for (const [elements, message] of [
        [
          [columns("el_row", [[section("el_inner")], []])],
          `Element "el_inner" is a section inside columns: email can't nest sections`,
        ],
        [
          [section("el_outer", [section("el_inner")])],
          `Element "el_inner" is a section inside a section: email can't nest sections`,
        ],
        [
          [section("el_outer", [ifSet("el_if", [section("el_inner")])])],
          `Element "el_inner" is a section inside a section: email can't nest sections`,
        ],
        [
          [section("el_outer", [columns("el_row", [[section("el_inner")], []])])],
          `Element "el_inner" is a section inside columns: email can't nest sections`,
        ],
        [
          [section("el_outer", [columns("el_row", [[columns("el_inner", [[], []])], []])])],
          `Element "el_inner" is a columns Element inside columns: email can't nest columns`,
        ],
      ] as const) {
        expect(await refusal(workspace, { design: { version: 1, elements } })).toBe(message);
      }
      // Columns in a section are rows of it (docs/adr/0091).
      await ok(
        workspace.put(designPath, {
          design: { version: 1, elements: [section("el_outer", [columns("el_row", [[], []])])] },
        }),
      );
    });

    test("a font can only be a list of font names: nothing that ends the style or starts markup", async () => {
      const workspace = await platform();

      await ok(
        workspace.put(designPath, font(`"SF Pro Display", 'Helvetica Neue', Arial, sans-serif`)),
      );
      for (const fontFamily of [
        "Arial; color: red",
        "Arial</style><script>",
        "Arial} body { color: red",
        `"Arial`,
        "url(https://evil.example/f.woff)",
        "Arial\\3b color: red",
        "a".repeat(201),
      ]) {
        expect({ fontFamily, message: await refusal(workspace, font(fontFamily)) }).toEqual({
          fontFamily,
          message: expect.stringMatching(/font/i),
        });
      }
    });

    test("padding is pixels or a bare 0 for any side; other unitless numbers and leading zeros are refused", async () => {
      const workspace = await platform();

      for (const padding of ["0", "0 20px", "20px 0", "0 0 8px 0", "0px 16px", "16px"]) {
        await ok(workspace.put(designPath, padded(padding)));
      }
      for (const padding of ["05px", "5", "0 5", "20px 00", "1.5px", "-4px", "0 20px 0 0 0"]) {
        expect({ padding, message: await refusal(workspace, padded(padding)) }).toEqual({
          padding,
          message: expect.stringMatching(/padding in pixels/i),
        });
      }
    });

    test("a design over 200 Elements is refused", async () => {
      const workspace = await platform();
      await ok(workspace.put(designPath, { design: { version: 1, elements: texts(200) } }));

      expect(await refusal(workspace, { design: { version: 1, elements: texts(201) } })).toBe(
        "A Body design holds at most 200 Elements; this one has 201",
      );
    });

    test("Elements nested more than 4 deep are refused", async () => {
      const workspace = await platform();
      await ok(workspace.put(designPath, { design: { version: 1, elements: [nested(3)] } }));

      expect(await refusal(workspace, { design: { version: 1, elements: [nested(4)] } })).toBe(
        "Elements nest at most 4 deep in a Body design; this one goes 5 deep",
      );
    });

    test("a design nested thousands deep is refused with 400 before it's parsed", async () => {
      const workspace = await platform();
      let deep: unknown = { id: "el_leaf", type: "text" };
      for (let i = 0; i < 2000; i++) {
        deep = {
          id: `el_c${i}`,
          type: "conditional",
          condition: { variable: "a" },
          children: [deep],
        };
      }

      expect(await refusal(workspace, { design: { version: 1, elements: [deep] } })).toBe(
        "Elements nest at most 4 deep in a Body design; this one goes 2001 deep",
      );
      // What it replaces is bounded the same way.
      expect(
        await refusal(workspace, {
          design: { version: 1, elements: [] },
          replaces: { version: 1, elements: [deep] },
        }),
      ).toMatch(/^Elements nest at most 4 deep/);
    });

    test("a design write's request over 256 KB is refused with 413 unread", async () => {
      const workspace = await platform();
      const response = await workspace.put(designPath, {
        design: { version: 1, elements: [] },
        padding: "x".repeat(300 * 1024),
      });

      expect(response.status).toBe(413);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        "payload_too_large",
      );
    });

    test("columns inside columns are refused: email can't nest them", async () => {
      const workspace = await platform();
      const inner = { id: "el_inner", type: "columns", children: [[], []] };

      expect(
        await refusal(workspace, {
          design: {
            version: 1,
            elements: [{ id: "el_outer", type: "columns", children: [[inner], []] }],
          },
        }),
      ).toBe(`Element "el_inner" is a columns Element inside columns: email can't nest columns`);
    });

    test("a design over 64 KB of JSON is refused", async () => {
      const workspace = await platform();
      const url = `https://cdn.example/${"a".repeat(2000)}.png`;
      const images = (count: number) =>
        Array.from({ length: count }, (_, i) => ({ id: `el_i${i}`, type: "image", src: url }));

      await ok(workspace.put(designPath, { design: { version: 1, elements: images(30) } }));
      expect(await refusal(workspace, { design: { version: 1, elements: images(33) } })).toMatch(
        /^A Body design is at most 64 KB of JSON; this one is 6\d KB$/,
      );
    });

    test("a condition's value can't hold what a Liquid string can't: a double quote, a backslash, a line break", async () => {
      const workspace = await platform();

      await ok(workspace.put(designPath, comparing("gold & silver's")));
      for (const equals of ['say "hi"', "C:\\new", "abc\\", "two\nlines"]) {
        expect(await refusal(workspace, comparing(equals))).toBe(
          "A condition's value can't hold a double quote, a backslash or a line break",
        );
      }
    });

    test("Element IDs are unique and well formed, and types and props are known", async () => {
      const workspace = await platform();

      expect(
        await refusal(workspace, {
          design: { version: 1, elements: [...texts(1), ...texts(1)] },
        }),
      ).toBe('Element ID "el_t0" is used twice; each Element needs its own');
      expect(
        await refusal(workspace, {
          design: { version: 1, elements: [{ id: "heading", type: "text" }] },
        }),
      ).toMatch(/Element ID like el_a1b2c3/);
      for (const element of [
        { id: "el_x", type: "video" },
        { id: "el_x", type: "text", html: "<b>raw</b>" },
        { id: "el_x", type: "button" },
        { id: "el_x", type: "text", style: { color: "red; background: url(x)" } },
        { id: "el_x", type: "columns", children: [[]] },
        { id: "el_x", type: "columns", children: [[], [], [], [], []] },
      ]) {
        expect(
          (await workspace.put(designPath, { design: { version: 1, elements: [element] } })).status,
        ).toBe(400);
      }
      expect(
        (await workspace.put(designPath, { design: { version: 2, elements: [] } })).status,
      ).toBe(400);
    });
  });

  describe("Element Slots", () => {
    const withoutCta = { ...design, elements: design.elements.filter((e) => e.id !== "el_cta") };

    test("an Element's text, label and alt are Slots with a value per locale", async () => {
      const workspace = await platform();
      await ok(workspace.put(designPath, { design }));
      await ok(workspace.put(slotPath("el_heading.text"), { value: "Hello {{ firstName }}" }));
      await ok(workspace.put(slotPath("el_heading.text", "fr"), { value: "Bonjour" }));
      await ok(workspace.put(slotPath("el_cta.label"), { value: "View booking" }));
      await ok(workspace.put(slotPath("el_photo.alt"), { value: "Harbour room" }));

      expect(await slotValues(workspace)).toMatchObject({
        "en-US": {
          "el_heading.text": "Hello {{ firstName }} (workspace)",
          "el_cta.label": "View booking (workspace)",
          "el_photo.alt": "Harbour room (workspace)",
        },
        fr: { "el_heading.text": "Bonjour (workspace)" },
      });
      expect((await workspace.put(slotPath("el_heading.href"), { value: "x" })).status).toBe(400);
    });

    test("writing a design removes the Element Slots of the Elements it removed, in every locale", async () => {
      const workspace = await platform();
      await ok(workspace.put(designPath, { design }));
      await ok(workspace.put(slotPath("el_cta.label"), { value: "View booking" }));
      await ok(workspace.put(slotPath("el_cta.label", "fr"), { value: "Voir" }));
      await ok(workspace.put(slotPath("el_heading.text"), { value: "Hello" }));

      const written = await ok(workspace.put(designPath, { design: withoutCta }));

      expect(
        ((await written.json()) as { removedSlots: string[] }).removedSlots.toSorted(),
      ).toEqual([
        `templates/${template}/slots/el_cta.label/en-US`,
        `templates/${template}/slots/el_cta.label/fr`,
      ]);
      const slots = await slotValues(workspace);
      expect(slots["en-US"]).toEqual({
        subject: "Your booking (workspace)",
        body: "<p>Classic body</p> (workspace)",
        "el_heading.text": "Hello (workspace)",
      });
      expect(slots.fr).toBeUndefined();
    });

    test("writing a design where an Element changed type removes the Element Slot its old type had", async () => {
      const workspace = await platform();
      await ok(workspace.put(designPath, { design }));
      await ok(workspace.put(slotPath("el_heading.text"), { value: "Hello" }));
      await ok(workspace.put(slotPath("el_heading.text", "fr"), { value: "Bonjour" }));
      const asButton = {
        ...design,
        elements: design.elements.map((element) =>
          element.id === "el_heading"
            ? { id: "el_heading", type: "button", url: "https://stayline.example" }
            : element,
        ),
      };

      const written = await ok(workspace.put(designPath, { design: asButton }));
      await ok(workspace.put(slotPath("el_heading.label"), { value: "Book" }));
      await ok(workspace.put(slotPath("el_photo.alt"), { value: "Harbour room" }));

      expect(
        ((await written.json()) as { removedSlots: string[] }).removedSlots.toSorted(),
      ).toEqual([
        `templates/${template}/slots/el_heading.text/en-US`,
        `templates/${template}/slots/el_heading.text/fr`,
      ]);
      const slots = await slotValues(workspace);
      expect(slots["en-US"]!["el_heading.text"]).toBeUndefined();
      expect(slots["en-US"]!["el_heading.label"]).toBe("Book (workspace)");
      const preview = await ok(workspace.owner.post("/v1/preview", { template }));
      const { checks } = (await preview.json()) as { checks: { message: string }[] };
      expect(checks.map((check) => check.message).join("\n")).not.toContain("el_heading");
    });

    test("clearing the design removes its Element Slots", async () => {
      const workspace = await platform();
      await ok(workspace.put(designPath, { design }));
      await ok(workspace.put(slotPath("el_cta.label"), { value: "View booking" }));

      expect((await workspace.delete(designPath)).status).toBe(204);
      expect((await slotValues(workspace))["en-US"]!["el_cta.label"]).toBeUndefined();
    });

    test("the audit log records the design's change and each Element Slot it removed", async () => {
      const workspace = await platform();
      await ok(workspace.put(designPath, { design }));
      await ok(workspace.put(slotPath("el_cta.label"), { value: "Harbour CTA" }));
      await ok(workspace.put(designPath, { design: withoutCta }));

      const response = await ok(workspace.owner.get("/v1/audit"));
      const { events } = (await response.json()) as {
        events: { method: string; path: string; keyId: string | null; change: unknown }[];
      };
      const designWrites = events.filter((event) => event.path === designPath);
      expect(designWrites[0]).toMatchObject({
        method: "PUT",
        change: { before: JSON.stringify(design), after: JSON.stringify(withoutCta) },
      });
      expect(events).toContainEqual(
        expect.objectContaining({
          method: "DELETE",
          path: `/v1/templates/${template}/slots/el_cta.label/en-US`,
          keyId: designWrites[0]!.keyId,
          change: { before: "Harbour CTA", after: null },
        }),
      );
    });
  });

  describe("drafts", () => {
    const draftPath = `templates/${template}/body-design`;

    test("a design is a draft: the drafts status and review show it and who saved it", async () => {
      const workspace = await platform();
      await ok(workspace.owner.post("/v1/publish"));
      const status = async () =>
        (await (await ok(workspace.get("/v1/drafts/status"))).json()) as object;
      expect(await status()).toEqual({ publishedVersion: 1, unpublishedChanges: false });

      await ok(workspace.put(designPath, { design }));

      expect(await status()).toEqual({ publishedVersion: 1, unpublishedChanges: true });
      const drafts = (await (await ok(workspace.get("/v1/drafts"))).json()) as {
        values: Record<string, string>;
        changes: { added: string[] };
        writers: Record<string, { keyId: string | null }>;
      };
      expect(drafts.changes.added).toEqual([draftPath]);
      expect(JSON.parse(drafts.values[draftPath]!)).toEqual(design);
      expect(drafts.writers[draftPath]).toMatchObject({ keyId: expect.any(String) });
    });

    test("a published design is in the Version's diff, and the SDK sends it instead of the body Slot", async () => {
      const workspace = await platform();
      await ok(workspace.put(designPath, { design }));
      await ok(workspace.put(slotPath("el_photo.alt"), { value: "The room" }));
      await ok(workspace.put(slotPath("el_heading.text"), { value: "Designed heading" }));

      const published = (await (await ok(workspace.owner.post("/v1/publish"))).json()) as {
        version: number;
      };
      const version = (await (
        await ok(workspace.get(`/v1/versions/${published.version}`))
      ).json()) as {
        diff: { added: string[] };
      };
      expect(version.diff.added).toContain(draftPath);

      const livery = createLivery({
        apiKey: await workspace.sdkKey(),
        baseUrl: BASE_URL,
        fetch: api.fetch,
        publicKeys: api.publicKeys,
        cacheDir: false,
      });
      try {
        const email = await livery.render({ template, data: {} });
        expect(email.html).toContain("Designed heading");
        expect(email.html).not.toContain("Classic body");
      } finally {
        livery.close();
      }
    });

    test("a rollback that resets the drafts puts the design back as it was", async () => {
      const workspace = await platform();
      await ok(workspace.put(designPath, { design }));
      await ok(workspace.put(slotPath("el_photo.alt"), { value: "The room" }));
      await ok(workspace.owner.post("/v1/publish"));
      await ok(workspace.delete(designPath));
      await ok(workspace.owner.post("/v1/publish"));

      await ok(workspace.owner.post("/v1/versions/1/rollback", { resetDrafts: true }));

      expect(await (await ok(workspace.get(designPath))).json()).toEqual({
        design,
        source: "workspace",
      });
    });

    test("an Editor drafts designs", async () => {
      const workspace = await platform();
      const editor = await workspace.addMember("editor");
      expect((await editor.put(designPath, { design })).status).toBe(200);
    });
  });
});
