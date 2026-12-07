import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";

/**
 * The Workspace's Layout: MJML with publish-time Liquid (`{{ theme.<field> }}`,
 * `{{ workspace.name }}`, `{{ slot.<name> }}`). Publish compiles and checks it; this bound only
 * protects storage.
 */
export const LayoutDraft = z
  .object({ mjml: z.string().min(1, "The Layout can't be empty").max(200_000) })
  .openapi("LayoutDraft");

export const getLayout = createRoute({
  method: "get",
  path: "/v1/layout",
  summary: "The Workspace's Layout MJML, drafts included",
  responses: {
    200: { description: "The Layout.", content: { "application/json": { schema: LayoutDraft } } },
  },
});

export const setLayout = createRoute({
  method: "put",
  path: "/v1/layout",
  summary: "Replace the Workspace's Layout MJML (draft until the next publish)",
  request: {
    body: { required: true, content: { "application/json": { schema: LayoutDraft } } },
  },
  responses: {
    200: {
      description: "The stored draft.",
      content: {
        "application/json": { schema: LayoutDraft.extend({ state: z.literal("draft") }) },
      },
    },
    400: { description: "Invalid input.", content: { "application/json": { schema: ErrorBody } } },
  },
});

export type LayoutDraft = z.infer<typeof LayoutDraft>;

/**
 * The look of the Layout's section around the body (the one holding `{{ slot.body }}`), as the
 * designer's canvas draws the body on: its background colour (or its `<mj-wrapper>`'s), corners
 * and padding, as CSS. Each is absent when the Layout doesn't set it as a literal or as a plain
 * `{{ theme.<field> }}`; the canvas then draws white, square, with MJML's own padding.
 */
export const LayoutBody = z
  .object({
    backgroundColor: z.string().optional(),
    borderRadius: z.string().optional(),
    /** Top, right, bottom and left, as CSS orders them: `24px 32px`, `20px 20px 20px 8px`. */
    padding: z.string().optional(),
    /** The section's border on all four sides, as CSS: `1px solid #e5e7eb`. */
    border: z.string().optional(),
    /** The email's width in pixels (`<mj-body width>`); absent, MJML's 600. */
    width: z.number().optional(),
    /**
     * The page shown above and below the card, in pixels: the Theme's `cardMargin` where the
     * Layout draws it as the default Layout does (a spacer of that height); absent for none.
     */
    margin: z.number().optional(),
  })
  .openapi("LayoutBody");
export type LayoutBody = z.infer<typeof LayoutBody>;

/**
 * Every new Workspace starts with this Layout: a shell, since the design owns the whole email
 * (ADR 0049). The logo, any header image and the footer are Elements of the design, not the
 * Layout's. Its Liquid runs once, at publish, with `theme` (resolved Theme fields) and `slot`
 * (placeholders for each Slot's Liquid). The title is the subject line, and an optional
 * `preheader` Slot sets the preview text inboxes show after the subject. Links take the primary
 * colour, from a style in the head: not inlined, since inlining re-serialises the whole email, the
 * Slots' Liquid included. The Brand's background colour is around the email, and the design sits
 * on a card in the Brand's card colour (white by default, docs/adr/0081) in one section, its host.
 * The Brand's card margin is the page shown around the card: above and below it, and beside it
 * on a screen narrower than the card and that space (docs/adr/0109), where the card's sections
 * (`lv-card`) take it as their side margin. Compile sets `<html lang>` to each email's locale.
 */
export const DEFAULT_LAYOUT = `<mjml>
  <mj-head>
    <mj-title>{{ slot.subject }}</mj-title>
    {% if slot.preheader != "" %}<mj-preview>{{ slot.preheader }}</mj-preview>{% endif %}
    <mj-attributes>
      <mj-all font-family="{{ theme.fontFamily }}" />
      <mj-text color="{{ theme.textColor }}" font-size="16px" line-height="24px" />
    </mj-attributes>
    <mj-style>
      a { color: {{ theme.primaryColor }}; }
    </mj-style>
    {% if theme.cardMargin != "0" %}<mj-style>@media only screen and (max-width:{{ theme.emailWidth | plus: theme.cardMargin | plus: theme.cardMargin | minus: 1 }}px){.lv-card{margin-left:{{ theme.cardMargin }}px!important;margin-right:{{ theme.cardMargin }}px!important}}</mj-style>{% endif %}
  </mj-head>
  <mj-body background-color="{{ theme.backgroundColor }}" width="{{ theme.emailWidth }}px">
    {% if theme.cardMargin != "0" %}<mj-section padding="0px"><mj-column><mj-spacer height="{{ theme.cardMargin }}px" /></mj-column></mj-section>{% endif %}
    <mj-section background-color="{{ theme.cardColor }}" padding="{{ theme.cardPadding }}px 0"{% if theme.cardRadius != "0" %} border-radius="{{ theme.cardRadius }}px"{% endif %}{% if theme.cardBorderWidth != "0" %} border="{{ theme.cardBorderWidth }}px solid {{ theme.cardBorderColor }}"{% endif %}{% if theme.cardMargin != "0" %} css-class="lv-card"{% endif %}>
      <mj-column>
        <mj-text>{{ slot.body }}</mj-text>
      </mj-column>
    </mj-section>
    {% if theme.cardMargin != "0" %}<mj-section padding="0px"><mj-column><mj-spacer height="{{ theme.cardMargin }}px" /></mj-column></mj-section>{% endif %}
  </mj-body>
</mjml>
`;

/** The default Layout before its card margin showed beside the card (docs/adr/0109). */
const layoutMarginAboveAndBelow = `<mjml>
  <mj-head>
    <mj-title>{{ slot.subject }}</mj-title>
    {% if slot.preheader != "" %}<mj-preview>{{ slot.preheader }}</mj-preview>{% endif %}
    <mj-attributes>
      <mj-all font-family="{{ theme.fontFamily }}" />
      <mj-text color="{{ theme.textColor }}" font-size="16px" line-height="24px" />
    </mj-attributes>
    <mj-style>
      a { color: {{ theme.primaryColor }}; }
    </mj-style>
  </mj-head>
  <mj-body background-color="{{ theme.backgroundColor }}" width="{{ theme.emailWidth }}px">
    {% if theme.cardMargin != "0" %}<mj-section padding="0px"><mj-column><mj-spacer height="{{ theme.cardMargin }}px" /></mj-column></mj-section>{% endif %}
    <mj-section background-color="{{ theme.cardColor }}" padding="{{ theme.cardPadding }}px 0"{% if theme.cardRadius != "0" %} border-radius="{{ theme.cardRadius }}px"{% endif %}{% if theme.cardBorderWidth != "0" %} border="{{ theme.cardBorderWidth }}px solid {{ theme.cardBorderColor }}"{% endif %}>
      <mj-column>
        <mj-text>{{ slot.body }}</mj-text>
      </mj-column>
    </mj-section>
    {% if theme.cardMargin != "0" %}<mj-section padding="0px"><mj-column><mj-spacer height="{{ theme.cardMargin }}px" /></mj-column></mj-section>{% endif %}
  </mj-body>
</mjml>
`;

/** The default Layout as it was when its card was a plain section with this opening tag. */
const pastDefaultLayout = (card: string) => `<mjml>
  <mj-head>
    <mj-title>{{ slot.subject }}</mj-title>
    {% if slot.preheader != "" %}<mj-preview>{{ slot.preheader }}</mj-preview>{% endif %}
    <mj-attributes>
      <mj-all font-family="{{ theme.fontFamily }}" />
      <mj-text color="{{ theme.textColor }}" font-size="16px" line-height="24px" />
    </mj-attributes>
    <mj-style>
      a { color: {{ theme.primaryColor }}; }
    </mj-style>
  </mj-head>
  <mj-body background-color="{{ theme.backgroundColor }}">
    ${card}
      <mj-column>
        <mj-text>{{ slot.body }}</mj-text>
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>
`;

/**
 * The default Layouts Livery shipped before this one: a fixed white card, then one in the
 * Brand's card colour (docs/adr/0081), then one whose card margin was above and below the card
 * only. Each compiles, with the Theme fields it read, to the same email as `DEFAULT_LAYOUT`
 * does, byte for byte, but for that margin beside the card on narrow screens. Workspaces made
 * before keep one stored, and in their Versions. When the default Layout changes, the one it
 * replaces joins this list.
 */
export const PAST_DEFAULT_LAYOUTS: readonly string[] = [
  pastDefaultLayout('<mj-section background-color="#ffffff">'),
  pastDefaultLayout('<mj-section background-color="{{ theme.cardColor }}">'),
  layoutMarginAboveAndBelow,
];

/**
 * The Layout an email is built with, the canvas is drawn from, and drafts are compared by:
 * `mjml` as stored, except that a default Layout of an earlier Livery is today's
 * (docs/adr/0081, docs/adr/0088). So a Workspace that never wrote a Layout of its own follows
 * the default one, with no Layout change waiting for anyone to publish. A Layout someone wrote
 * is never touched.
 */
export function currentLayout(mjml: string): string {
  return PAST_DEFAULT_LAYOUTS.includes(mjml) ? DEFAULT_LAYOUT : mjml;
}

const BODY_SLOT = /\{\{-?\s*slot\.body\s*-?\}\}/;
const MJML_TAG = /<(\/?)(mj-[a-z-]+)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const MJML_ATTRIBUTE = /([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const THEME_OUTPUT = /\{\{-?\s*theme\.([A-Za-z]+)\s*-?\}\}/g;
/** Inside a tag: `{% if theme.cardRadius != "0" %} border-radius="…"{% endif %}`. */
const THEME_TEST =
  /\{%-?\s*if\s+theme\.([A-Za-z]+)\s*(!=|==)\s*"([^"]*)"\s*-?%\}([\s\S]*?)\{%-?\s*endif\s*-?%\}/g;
const CSS_BORDER =
  /^\d+px (solid|dashed|dotted) (#[0-9a-fA-F]{3,8}|rgba?\([0-9.,\s]+\)|[a-zA-Z]+)$/;
const CARD_MARGIN = /<mj-spacer\b[^>]*\bheight="\{\{-?\s*theme\.cardMargin\s*-?\}\}px"/;
const CSS_COLOR = /^(#[0-9a-fA-F]{3,8}|rgba?\([0-9.,%\s]+\)|[a-zA-Z]+)$/;
const CSS_LENGTH = "(?:0|\\d+(?:\\.\\d+)?(?:px|%))";
const CSS_LENGTHS = new RegExp(`^${CSS_LENGTH}(?: ${CSS_LENGTH}){0,3}$`);
/** MJML's own `<mj-section>` padding, for the sides a Layout leaves out. */
const MJML_SECTION_PADDING = ["20px", "0", "20px", "0"] as const;

/**
 * The Layout's body section's look (`LayoutBody`), read from its MJML as written, with
 * `{{ theme.<field> }}` taken from `theme` (the resolved Theme). It reads the tags only, and
 * of the Layout's Liquid tags only a test of a Theme field inside a tag, as the default Layout
 * writes its card's corners and border: it's for drawing, never for sending.
 */
export function layoutBody(
  stored: string,
  theme: Readonly<Record<string, string | undefined>>,
): LayoutBody {
  const mjml = currentLayout(stored);
  const at = mjml.search(BODY_SLOT);
  if (at === -1) return {};
  const open: { name: string; attributes: Record<string, string> }[] = [];
  for (const match of mjml.slice(0, at).matchAll(MJML_TAG)) {
    const [, closing, name = "", rest = ""] = match;
    if (closing) {
      const index = open.findLastIndex((tag) => tag.name === name);
      if (index !== -1) open.length = index;
    } else if (!rest.trimEnd().endsWith("/")) {
      const attributes: Record<string, string> = {};
      // An attribute the Layout writes only when a Theme field says so is there, or isn't.
      const written = rest.replace(
        THEME_TEST,
        (_test, field: string, operator: string, literal: string, then: string) =>
          ((theme[field]?.trim() ?? "") === literal) === (operator === "==") ? then : "",
      );
      for (const [, key = "", double, single] of written.matchAll(MJML_ATTRIBUTE)) {
        attributes[key] = double ?? single ?? "";
      }
      open.push({ name, attributes });
    }
  }
  const sectionAt = open.findLastIndex((tag) => tag.name === "mj-section");
  const section = open[sectionAt]?.attributes;
  if (!section) return {};
  const wrapper = open.slice(0, sectionAt).findLast((tag) => tag.name === "mj-wrapper")?.attributes;

  const value = (raw: string | undefined, valid: RegExp): string | undefined => {
    const text = raw?.trim();
    if (!text) return undefined;
    // A Theme field the Theme doesn't have leaves its `{{` in, which no value here can hold.
    const resolved = text.replace(
      THEME_OUTPUT,
      (output, field: string) => theme[field]?.trim() || output,
    );
    return !/\{[{%]/.test(resolved) && valid.test(resolved) ? resolved : undefined;
  };
  const color =
    section["background-color"] !== undefined
      ? value(section["background-color"], CSS_COLOR)
      : value(wrapper?.["background-color"], CSS_COLOR);
  const radius = value(section["border-radius"], CSS_LENGTHS);
  const padding = sectionPadding(section, (raw) => value(raw, CSS_LENGTHS));
  const border = value(section["border"], CSS_BORDER);
  const body = open.find((tag) => tag.name === "mj-body")?.attributes;
  const width = /^(\d+)px$/.exec(value(body?.["width"], CSS_LENGTHS) ?? "")?.[1];
  const margin = CARD_MARGIN.test(mjml) ? Number(theme["cardMargin"] ?? 0) : 0;
  return {
    ...(color && { backgroundColor: color }),
    ...(radius && { borderRadius: radius }),
    ...(padding && { padding }),
    ...(border && { border }),
    ...(width && Number(width) !== 600 && { width: Number(width) }),
    ...(margin > 0 && { margin }),
  };
}

/** A section's padding from its `padding` and `padding-<side>` attributes, or undefined for none. */
function sectionPadding(
  section: Readonly<Record<string, string>>,
  value: (raw: string | undefined) => string | undefined,
): string | undefined {
  const shorthand = value(section["padding"]);
  const own = ["top", "right", "bottom", "left"].map(
    (side) => value(section[`padding-${side}`])?.split(" ")[0],
  );
  if (own.every((side) => side === undefined)) return shorthand;
  const [top = "0", right = top, bottom = top, left = right] =
    shorthand?.split(" ") ?? MJML_SECTION_PADDING;
  return [top, right, bottom, left].map((side, index) => own[index] ?? side).join(" ");
}
