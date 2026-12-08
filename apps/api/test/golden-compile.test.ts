/**
 * Golden files: the compiled email for each Layout × Theme fixture, as the SDK downloads it
 * (spec #1, Testing Decisions), to catch MJML and Liquid escaping regressions. The default
 * Layout is the shell a design fills (ADR 0049); the card Layout is a custom one.
 *
 * Through Seam 1 rather than compile() alone: push, draft, publish and GET /v1/bundle run the
 * real path, Theme defaults and level resolution included. A diff here is a change in what
 * recipients get; read it before running `pnpm vitest run --project api golden -u`.
 */
import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import { BUILT_IN_STARTERS, DEFAULT_LAYOUT } from "@livery/compile";
import type { Bundle, BundleManifest } from "@livery/contract";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi } from "./harness.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));

/** A second Layout: Theme values in attributes and text, and a Liquid branch on a Theme value. */
const CARD_LAYOUT = `<mjml>
  <mj-body background-color="{{ theme.backgroundColor }}">
    <mj-section background-color="#ffffff" padding="24px">
      <mj-column>
        <mj-text font-family="{{ theme.fontFamily }}" color="{{ theme.primaryColor }}" font-size="20px">Tom &amp; Jerry's</mj-text>
        <mj-text font-family="{{ theme.fontFamily }}" color="{{ theme.textColor }}">{{ slot.body }}</mj-text>
        <mj-divider border-color="{{ theme.primaryColor }}" />
        {% if theme.footer != "" %}<mj-text font-size="12px">{{ theme.footer }}</mj-text>{% endif %}
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>
`;

const LAYOUTS = { default: DEFAULT_LAYOUT, card: CARD_LAYOUT } as const;

/**
 * Theme overrides. `special` has HTML-special characters and Liquid-looking text in values
 * that land in text and in attributes.
 */
const THEMES: Record<string, Record<string, string>> = {
  default: {},
  special: {
    primaryColor: "#0a7d5c",
    fontFamily: "'Trebuchet MS', <script>, sans-serif",
    footer: `Tom & Jerry's <b>Inn</b> "5 > 3" {{ firstName }} {% if true %}x{% endif %}`,
  },
};

/** The Theme the built-in Starters' golden files are made in: a logo and colours of its own. */
const STARTER_THEME: Record<string, string> = {
  logoUrl: "https://cdn.harbour.example/logo.png",
  senderName: "Harbour & Co",
  primaryColor: "#0a7d5c",
  backgroundColor: "#eef2f0",
};

/** A Template's schema and sample, written in place of the fixture's. */
interface TemplateFixture {
  schema: Record<string, unknown>;
  sample: Record<string, unknown>;
}

/** The fixture Template's sample payload (fixtures/livery.templates.ts). */
const SAMPLE = { firstName: "Ada", reference: "B-1042", date: "12 May" };

/**
 * One Body design per Element type, and one for conditionals, each with its Element Slots'
 * en-US values. Style props are set on one Element and left to the Theme on another, and text
 * and URLs carry HTML-special characters. `template` replaces the fixture Template's schema and
 * sample, for a design that reads more than they have.
 */
const DESIGNS: Record<
  string,
  {
    elements: unknown[];
    slots: Record<string, string>;
    template?: TemplateFixture;
    /** Theme fields set before the publish. */
    theme?: Record<string, string>;
  }
> = {
  // The Theme's logo, linked, and one of its own from Liquid; Elements bound to the Theme's colours.
  logo: {
    elements: [
      {
        id: "el_themed",
        type: "logo",
        href: "https://stayline.example/?from=email&a=1",
        width: 160,
        style: { align: "left", padding: "24px 25px 8px" },
      },
      {
        id: "el_own",
        type: "logo",
        src: "https://cdn.stayline.example/logos/{{ reference }}.png",
        alt: 'Tom & Jerry\'s "Inn"',
      },
      { id: "el_title", type: "text", style: { color: "theme.primaryColor", fontSize: 24 } },
      {
        id: "el_band",
        type: "section",
        style: {
          backgroundColor: "theme.primaryColor",
          borderColor: "theme.textColor",
          borderWidth: 2,
        },
        children: [
          { id: "el_on", type: "text", style: { color: "theme.backgroundColor" } },
          {
            id: "el_go",
            type: "button",
            url: "https://stayline.example",
            style: { buttonColor: "theme.backgroundColor", textColor: "theme.primaryColor" },
          },
        ],
      },
      { id: "el_rule", type: "divider", style: { color: "theme.textColor" } },
    ],
    slots: {
      "el_title.text": "Welcome, {{ firstName }}",
      "el_on.text": "On the Theme's colour",
      "el_go.label": "Book again",
    },
    theme: {
      logoUrl: "https://cdn.stayline.example/logo.png?w=320&h=80",
      senderName: `Tom & Jerry's "Inn"`,
      primaryColor: "#0a7d5c",
      textColor: "#1f2937",
      backgroundColor: "#f5efe6",
    },
  },
  // Hand-written HTML, Liquid and special characters kept as written.
  html: {
    elements: [
      { id: "el_raw", type: "html" },
      { id: "el_box", type: "html", style: { padding: "0px", backgroundColor: "#f5efe6" } },
    ],
    slots: {
      "el_raw.html":
        '<table role="presentation" width="100%"><tr><td style="padding:8px;border:1px solid #e5e7eb">Ref <b>{{ reference }}</b> &amp; {{ date }}</td><td align="right"><a href="https://stayline.example/b/{{ reference }}?a=1&amp;b=2">Manage</a></td></tr></table>',
      "el_box.html":
        '<p style="margin:0;padding:16px">{% if firstName %}Hi {{ firstName }}{% endif %}</p>',
    },
  },
  text: {
    elements: [
      { id: "el_hi", type: "text" },
      {
        id: "el_note",
        type: "text",
        style: {
          padding: "8px 24px",
          align: "center",
          color: "#6b7280",
          backgroundColor: "#f9fafb",
        },
      },
    ],
    slots: {
      "el_hi.text": "<p>Hi {{ firstName | escape }}, see you on {{ date }} &amp; after.</p>",
      "el_note.text": "Questions? Reply to this email.",
    },
  },
  button: {
    elements: [
      { id: "el_view", type: "button", url: "https://stayline.example/b/{{ reference }}?a=1&b=2" },
      {
        id: "el_cancel",
        type: "button",
        url: "mailto:help@stayline.example",
        style: {
          align: "left",
          buttonColor: "#ffffff",
          textColor: "#b91c1c",
          borderRadius: 0,
          padding: "4px 25px",
        },
      },
    ],
    slots: { "el_view.label": "See {{ reference }}", "el_cancel.label": "Cancel" },
  },
  image: {
    elements: [
      {
        id: "el_room",
        type: "image",
        src: "https://cdn.stayline.example/rooms/{{ reference }}.jpg",
        href: "https://stayline.example/rooms?ref={{ reference }}&view=1",
        width: 300,
        style: { align: "left", padding: "0px" },
      },
    ],
    slots: { "el_room.alt": 'Room "Sea view" & balcony for {{ firstName }}' },
  },
  divider: {
    elements: [
      { id: "el_line", type: "divider" },
      {
        id: "el_thick",
        type: "divider",
        style: { color: "#e5e7eb", thickness: 3, padding: "0px" },
      },
    ],
    slots: {},
  },
  spacer: {
    elements: [
      { id: "el_top", type: "text" },
      { id: "el_gap", type: "spacer", height: 32 },
      { id: "el_bottom", type: "text" },
    ],
    slots: { "el_top.text": "Above", "el_bottom.text": "Below" },
  },
  columns: {
    elements: [
      { id: "el_intro", type: "text" },
      {
        id: "el_row",
        type: "columns",
        style: { padding: "0px 8px" },
        children: [
          [{ id: "el_left", type: "text" }],
          [{ id: "el_mid", type: "text" }],
          [{ id: "el_right", type: "button", url: "https://stayline.example" }],
        ],
      },
      { id: "el_outro", type: "text" },
    ],
    slots: {
      "el_intro.text": "Your stay",
      "el_left.text": "Check-in {{ date }}",
      "el_mid.text": "Ref {{ reference }}",
      "el_right.label": "Manage",
      "el_outro.text": "See you soon",
    },
  },
  section: {
    elements: [
      {
        id: "el_hero",
        type: "section",
        style: {
          backgroundImage: "https://cdn.stayline.example/buildings/{{ reference }}.jpg?w=600&h=320",
          backgroundColor: "#1f2937",
          backgroundSize: "cover",
          backgroundPosition: "bottom",
          borderRadius: 16,
          padding: "64px 0px",
        },
        children: [
          {
            id: "el_name",
            type: "text",
            style: {
              align: "center",
              color: "#ffffff",
              fontSize: 36,
              fontWeight: 700,
              lineHeight: 44,
              letterSpacing: -0.5,
              fontFamily: `"SF Pro Display", 'Helvetica Neue', Arial, sans-serif`,
            },
          },
        ],
      },
      {
        id: "el_info",
        type: "section",
        style: {
          backgroundColor: "#f5efe6",
          borderRadius: 12,
          borderColor: "#e7dccb",
          borderWidth: 1,
          padding: "8px 0px",
        },
        children: [
          {
            id: "el_hours",
            type: "text",
            style: { fontSize: 18, lineHeight: 28, fontWeight: 300 },
          },
          {
            id: "el_photo",
            type: "image",
            src: "https://cdn.stayline.example/lobby.jpg",
            style: { borderRadius: 12 },
          },
        ],
      },
      { id: "el_after", type: "text" },
    ],
    slots: {
      "el_name.text": "The Harbour & Co. Building",
      "el_hours.text": "Front desk: 9 to 5, {{ date }}",
      "el_photo.alt": "The lobby",
      "el_after.text": "See you soon, {{ firstName }}",
    },
  },
  // Columns at their own widths, aligned and kept side by side; an outline pill button; a social
  // row; a dashed divider; colours with transparency; and a repeat over the nights of a stay,
  // with a row of columns for each.
  flex: {
    elements: [
      {
        id: "el_prices",
        type: "columns",
        widths: [25, 50, 25],
        style: { verticalAlign: "middle", padding: "0px 8px", backgroundColor: "#0a7d5c1a" },
        children: [
          [{ id: "el_was", type: "text", style: { color: "#22222299" } }],
          [{ id: "el_now", type: "text", style: { fontSize: 28, fontWeight: 700 } }],
          [{ id: "el_save", type: "text", style: { align: "right" } }],
        ],
      },
      {
        id: "el_manage",
        type: "button",
        url: "https://stayline.example/b/{{ reference }}?a=1&b=2",
        style: {
          buttonColor: "transparent",
          textColor: "#0a7d5c",
          borderColor: "#0a7d5c",
          borderWidth: 2,
          borderRadius: 100,
          fullWidth: true,
          fontSize: 16,
          fontWeight: 600,
          letterSpacing: 0.5,
          innerPadding: "14px 24px",
        },
      },
      { id: "el_rule", type: "divider", style: { lineStyle: "dashed", color: "#cccccc" } },
      {
        id: "el_nights",
        type: "repeat",
        variable: "nights",
        as: "night",
        limit: 10,
        children: [
          {
            id: "el_night",
            type: "columns",
            keepSideBySide: true,
            widths: [67, 33],
            children: [
              [{ id: "el_date", type: "text" }],
              [{ id: "el_rate", type: "text", style: { align: "right" } }],
            ],
          },
        ],
      },
      {
        id: "el_follow",
        type: "social",
        items: [
          { network: "facebook", href: "https://facebook.com/stayline" },
          { network: "instagram", href: "https://instagram.com/stayline" },
          { network: "threads", href: "https://threads.net/@stayline" },
          {
            network: "custom",
            href: "mailto:hello@stayline.example?subject={{ reference }}",
            src: "https://cdn.stayline.example/icons/mail.png",
            alt: "Email us",
          },
        ],
        style: { iconSize: 28, iconPadding: 6, align: "center" },
      },
    ],
    slots: {
      "el_was.text": "<s>$240</s>",
      "el_now.text": "$180 &amp; up",
      "el_save.text": "Save 25%",
      "el_manage.label": "Manage booking",
      "el_date.text": "Night {{ forloop.index }}: {{ night.date }}",
      "el_rate.text": "{{ night.rate }}",
    },
    template: {
      schema: {
        type: "object",
        properties: {
          firstName: { type: "string" },
          reference: { type: "string" },
          date: { type: "string" },
          nights: {
            type: "array",
            items: {
              type: "object",
              properties: { date: { type: "string" }, rate: { type: "string" } },
            },
          },
        },
      },
      sample: {
        ...SAMPLE,
        nights: [
          { date: "12 May", rate: "$180" },
          { date: "13 May", rate: "$195" },
        ],
      },
    },
  },
  conditional: {
    elements: [
      {
        id: "el_ifref",
        type: "conditional",
        condition: { variable: "reference", equals: "B-1042" },
        children: [{ id: "el_shown", type: "text" }],
      },
      {
        id: "el_ifdate",
        type: "conditional",
        condition: { variable: "date", equals: "1 Jan" },
        children: [{ id: "el_hidden", type: "text" }],
      },
      {
        id: "el_ifname",
        type: "conditional",
        condition: { variable: "firstName" },
        children: [
          {
            id: "el_row",
            type: "columns",
            children: [
              [{ id: "el_hello", type: "text" }],
              [{ id: "el_spacer", type: "spacer", height: 8 }],
            ],
          },
        ],
      },
    ],
    slots: {
      "el_shown.text": "Shown: the reference is B-1042",
      "el_hidden.text": "Hidden: the date isn't 1 Jan",
      "el_hello.text": "Hello {{ firstName }}",
    },
  },
};

describe("golden files: the compiled email for each Layout × Theme", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function compiledEmail(layout: string, theme: Record<string, string>) {
    const workspace = await api.createWorkspace("Golden");
    const quiet = { write: () => true };
    const pushed = await runCli(["push", "--file", templatesFile], {
      env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
      fetch: api.fetch,
      stdout: quiet,
      stderr: quiet,
    });
    expect(pushed).toBe(0);
    const drafts: [string, unknown][] = [
      ["/v1/templates/booking.confirmed/slots/subject/en-US", { value: "Booking {{ reference }}" }],
      [
        "/v1/templates/booking.confirmed/slots/body/en-US",
        { value: "<p>Hi {{ firstName | escape }}, see you on {{ date }} &amp; after.</p>" },
      ],
      ["/v1/layout", { mjml: layout }],
      ...Object.entries(theme).map(([field, value]): [string, unknown] => [
        `/v1/theme/${field}`,
        { value },
      ]),
    ];
    for (const [path, body] of drafts) {
      const saved = await workspace.put(path, body);
      expect({ path, status: saved.status }).toEqual({ path, status: 200 });
    }
    const published = await workspace.owner.post("/v1/publish");
    expect({ status: published.status, body: await published.text() }).toMatchObject({
      status: 201,
    });

    const manifest = (await (await workspace.get("/v1/bundle")).json()) as BundleManifest;
    const bundle = (await (
      await workspace.get(`/v1/bundle/files/${manifest.sha256}`)
    ).json()) as Bundle;
    return bundle.default.templates["booking.confirmed"]!.locales["en-US"]!;
  }

  /**
   * A Body design for booking.confirmed in the default Layout and Theme, published: its compiled
   * email, and the SDK's render of it with the sample payload.
   */
  async function designedEmail(
    elements: unknown[],
    slots: Record<string, string>,
    template?: TemplateFixture,
    theme: Record<string, string> = {},
  ) {
    const workspace = await api.createWorkspace("Golden design");
    const quiet = { write: () => true };
    const pushed = await runCli(["push", "--file", templatesFile], {
      env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
      fetch: api.fetch,
      stdout: quiet,
      stderr: quiet,
    });
    expect(pushed).toBe(0);
    const drafts: [string, unknown][] = [
      ...(template ? [["/v1/templates/booking.confirmed", template] as [string, unknown]] : []),
      [`/v1/templates/booking.confirmed/body-design`, { design: { version: 1, elements } }],
      ["/v1/templates/booking.confirmed/slots/subject/en-US", { value: "Booking {{ reference }}" }],
      ...Object.entries(slots).map(([slot, value]): [string, unknown] => [
        `/v1/templates/booking.confirmed/slots/${slot}/en-US`,
        { value },
      ]),
      ...Object.entries(theme).map(([field, value]): [string, unknown] => [
        `/v1/theme/${field}`,
        { value },
      ]),
    ];
    for (const [path, body] of drafts) {
      const saved = await workspace.put(path, body);
      expect({ path, status: saved.status }).toEqual({ path, status: 200 });
    }
    const published = await workspace.owner.post("/v1/publish");
    expect({ status: published.status, body: await published.text() }).toMatchObject({
      status: 201,
    });

    const manifest = (await (await workspace.get("/v1/bundle")).json()) as BundleManifest;
    const bundle = (await (
      await workspace.get(`/v1/bundle/files/${manifest.sha256}`)
    ).json()) as Bundle;
    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      const rendered = await livery.render({
        template: "booking.confirmed",
        data: template?.sample ?? SAMPLE,
      });
      return {
        compiled: bundle.default.templates["booking.confirmed"]!.locales["en-US"]!,
        rendered,
      };
    } finally {
      livery.close();
    }
  }

  for (const [name, { elements, slots, template, theme }] of Object.entries(DESIGNS)) {
    test(`Body design: ${name}`, async () => {
      const { compiled, rendered } = await designedEmail(elements, slots, template, theme);

      await expect(compiled.html).toMatchFileSnapshot(`./golden/design-${name}.html`);
      await expect(compiled.text).toMatchFileSnapshot(`./golden/design-${name}.txt`);
      await expect(rendered.html).toMatchFileSnapshot(`./golden/design-${name}.rendered.html`);
    });
  }

  /**
   * A built-in Starter as "New email" makes it (spec #50), in a Workspace with a Theme of its
   * own, published: its compiled email and the SDK's render of it.
   */
  async function starterEmail(id: string) {
    const workspace = await api.createWorkspace("Golden starter");
    const person = workspace.owner;
    const created = await person.put(`/v1/templates/${id}`, {
      schema: { type: "object", properties: {} },
      sample: {},
      source: "editor",
      starter: id,
    });
    expect({ status: created.status, body: await created.text() }).toMatchObject({ status: 200 });
    for (const [field, value] of Object.entries(STARTER_THEME)) {
      expect((await person.put(`/v1/theme/${field}`, { value })).status).toBe(200);
    }
    // Blank's instruction text holds a publish back (`starter_text`): written, as a person does
    // before publishing. Its preview text starts empty and stays so here.
    const written: [string, string][] =
      id === "blank"
        ? [
            ["subject", "A note from Harbour & Co"],
            ["el_text.text", "<p>We open again on Monday.</p>"],
          ]
        : [];
    for (const [slot, value] of written) {
      const put = await person.put(`/v1/templates/${id}/slots/${slot}/en-US`, { value });
      expect(put.status).toBe(200);
    }
    const published = await person.post("/v1/publish");
    expect({ status: published.status, body: await published.text() }).toMatchObject({
      status: 201,
    });
    const manifest = (await (await workspace.get("/v1/bundle")).json()) as BundleManifest;
    const bundle = (await (
      await workspace.get(`/v1/bundle/files/${manifest.sha256}`)
    ).json()) as Bundle;
    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      return {
        compiled: bundle.default.templates[id]!.locales["en-US"]!,
        // With the Starter's sample, as its preview shows it.
        rendered: await livery.render({
          template: id,
          data: BUILT_IN_STARTERS.find((starter) => starter.id === id)!.sample,
        }),
      };
    } finally {
      livery.close();
    }
  }

  for (const { id } of BUILT_IN_STARTERS) {
    test(`built-in Starter: ${id}`, async () => {
      const { compiled, rendered } = await starterEmail(id);

      await expect(compiled.html).toMatchFileSnapshot(`./golden/starter-${id}.html`);
      await expect(compiled.text).toMatchFileSnapshot(`./golden/starter-${id}.txt`);
      await expect(rendered.html).toMatchFileSnapshot(`./golden/starter-${id}.rendered.html`);
    });
  }

  for (const [layoutName, layout] of Object.entries(LAYOUTS)) {
    for (const [themeName, theme] of Object.entries(THEMES)) {
      test(`${layoutName} Layout × ${themeName} Theme`, async () => {
        const email = await compiledEmail(layout, theme);

        await expect(email.html).toMatchFileSnapshot(
          `./golden/${layoutName}-layout.${themeName}-theme.html`,
        );
        await expect(email.text).toMatchFileSnapshot(
          `./golden/${layoutName}-layout.${themeName}-theme.txt`,
        );
      });
    }
  }
});
