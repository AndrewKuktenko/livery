import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";
import { ResolvedValue } from "./resolved-value.ts";

/** The Theme's fields. Every Layout can read them as `{{ theme.<field> }}`. */
export const THEME_FIELDS = [
  "logoUrl",
  "headerImageUrl",
  "primaryColor",
  "backgroundColor",
  "cardColor",
  "emailWidth",
  "cardRadius",
  "cardBorderWidth",
  "cardBorderColor",
  "cardPadding",
  "cardMargin",
  "textColor",
  "linkColor",
  "linkUnderline",
  "fontFamily",
  "footer",
  "senderName",
  "senderAddress",
  "replyTo",
  "timeZone",
] as const;

/**
 * Whether a Text's links are underlined (the Theme's `linkUnderline`, docs/adr/0095): `on`
 * until it's set `off`. A Text's own `linkUnderline` wins over it.
 */
export const LINK_UNDERLINES = ["on", "off"] as const;

export const ThemeField = z.enum(THEME_FIELDS).openapi({ example: "primaryColor" });

/**
 * Whether `value` names an IANA time zone this runtime knows, such as `Europe/Paris` or `UTC`.
 * The Theme's `timeZone` must be one: the date filters show times in it (ADR 0031).
 */
export function isTimeZone(value: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/.test(value)) return false;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone !== "";
  } catch {
    return false;
  }
}

/**
 * WCAG's contrast ratio of a `#rrggbb` colour on white: 4.5 reads as body text, 3 as large text.
 * Anything else is 1, no contrast.
 */
export function contrastWithWhite(hex: string): number {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return 1;
  const [r, g, b] = [0, 2, 4]
    .map((at) => Number.parseInt(match[1]!.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

/**
 * The Theme fields that are a whole number of pixels, written without a unit (`"600"`), with the
 * least and most each takes and what it is in words (docs/adr/0088, docs/adr/0090): the email's
 * width, and the card's corners, border, padding above and below its blocks, and the page shown
 * above and below it. A Layout prints one as `{{ theme.emailWidth }}px`.
 */
export const THEME_PIXEL_FIELDS = {
  emailWidth: { min: 480, max: 800, name: "The email's width" },
  cardRadius: { min: 0, max: 40, name: "The card's corners" },
  cardBorderWidth: { min: 0, max: 8, name: "The card's border" },
  cardPadding: { min: 0, max: 80, name: "The card's padding" },
  cardMargin: { min: 0, max: 80, name: "The space above and below the card" },
} as const satisfies Partial<
  Record<(typeof THEME_FIELDS)[number], { min: number; max: number; name: string }>
>;
export type ThemePixelField = keyof typeof THEME_PIXEL_FIELDS;

/** Whether a Theme field is a whole number of pixels (`THEME_PIXEL_FIELDS`). */
export function isThemePixelField(field: string): field is ThemePixelField {
  return Object.hasOwn(THEME_PIXEL_FIELDS, field);
}

/** The widths Brand offers for an email by name, in pixels; another in range is a custom one. */
export const EMAIL_WIDTHS = { narrow: 480, standard: 600, wide: 700 } as const;

/** The widest an email can be, and so the widest an image's or a logo's own width. */
export const MAX_EMAIL_WIDTH = THEME_PIXEL_FIELDS.emailWidth.max;

/** The Theme fields that hold a colour. */
export const THEME_COLOUR_FIELDS: readonly ThemeField[] = [
  "primaryColor",
  "backgroundColor",
  "cardColor",
  "cardBorderColor",
  "textColor",
  "linkColor",
];

/** The colours with a name, `transparent` among them, as MJML knows them. */
const COLOUR_NAMES: ReadonlySet<string> = new Set(
  "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato transparent turquoise violet wheat white whitesmoke yellow yellowgreen".split(
    " ",
  ),
);
const HEX_COLOUR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const RGB_COLOUR = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i;
const RGBA_COLOUR =
  /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d(?:\.\d{1,3})?)\s*\)$/i;

/**
 * `value` as a colour an email can be built with, or undefined when it isn't one. Emails are
 * built by MJML, which takes fewer colours than a browser does: `#rgb` and `#rrggbb`, `rgb()` and
 * `rgba()` with commas, and the named colours (`transparent` too). Not eight-digit hex, `hsl()`,
 * `oklch()` or the space-separated `rgb(1 2 3)`. Returned as MJML reads it: trimmed, a name in
 * small letters. The API refuses anything else in a Theme colour, the editor says so as it's
 * typed, and compile falls back to the default for one stored before.
 */
export function emailColour(value: string): string | undefined {
  const text = value.trim();
  if (HEX_COLOUR.test(text)) return text;
  if (COLOUR_NAMES.has(text.toLowerCase())) return text.toLowerCase();
  const rgb = RGB_COLOUR.exec(text) ?? RGBA_COLOUR.exec(text);
  if (!rgb) return undefined;
  const [, red, green, blue, alpha] = rgb;
  return alpha === undefined
    ? `rgb(${red!},${green!},${blue!})`
    : `rgba(${red!},${green!},${blue!},${alpha})`;
}

/** Why a value can't be stored in a Theme field, or undefined when it can. */
export function themeValueProblem(field: ThemeField, value: string): string | undefined {
  if (isThemePixelField(field)) {
    const { min, max, name } = THEME_PIXEL_FIELDS[field];
    const pixels = /^(0|[1-9]\d{0,3})$/.test(value) ? Number(value) : Number.NaN;
    if (!(pixels >= min && pixels <= max)) {
      return `${name} is a whole number of pixels from ${min} to ${max}, without a unit, such as "${min === 0 ? Math.min(max, 12) : min}".`;
    }
  }
  if (THEME_COLOUR_FIELDS.includes(field) && emailColour(value) === undefined) {
    return value.trim() === ""
      ? "A colour can't be empty. Use a hex value such as #2b4fb8, or clear it to use the default."
      : `${JSON.stringify(value.trim())} isn't a colour emails can use. Use a hex value such as #2b4fb8.`;
  }
  if (field === "linkUnderline" && !(LINK_UNDERLINES as readonly string[]).includes(value)) {
    return `Links are underlined "on" or "off", not ${JSON.stringify(value)}.`;
  }
  if (field === "timeZone" && !isTimeZone(value)) {
    return `${JSON.stringify(value)} isn't an IANA time zone. Use a name such as "UTC", "Europe/Paris" or "America/New_York".`;
  }
  return undefined;
}

export const DraftValue = z.object({ value: z.string().max(10_000) }).openapi("DraftValue");

export const setThemeField = createRoute({
  method: "put",
  path: "/v1/theme/{field}",
  summary: "Set a Theme field (draft until the next publish)",
  request: {
    params: z.object({ field: ThemeField }),
    body: { required: true, content: { "application/json": { schema: DraftValue } } },
  },
  responses: {
    200: {
      description: "The stored draft value.",
      content: {
        "application/json": {
          schema: DraftValue.extend({ field: ThemeField, state: z.literal("draft") }),
        },
      },
    },
    400: {
      description: "Invalid input, such as a `timeZone` that isn't an IANA time zone.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export const clearThemeField = createRoute({
  method: "delete",
  path: "/v1/theme/{field}",
  summary: "Remove a Theme field's draft value, so it takes Livery's default again",
  request: { params: z.object({ field: ThemeField }) },
  responses: {
    204: { description: "Cleared (also when there was no value)." },
  },
});

export const ResolvedTheme = z
  .object({ fields: z.record(ThemeField, ResolvedValue) })
  .openapi("ResolvedTheme");

export const getTheme = createRoute({
  method: "get",
  path: "/v1/theme",
  summary:
    "Every Theme field as resolved for the Workspace, drafts included, with whether each is the Workspace's or the default",
  responses: {
    200: {
      description: "Every Theme field.",
      content: { "application/json": { schema: ResolvedTheme } },
    },
  },
});

export type ThemeField = z.infer<typeof ThemeField>;
export type ResolvedTheme = z.infer<typeof ResolvedTheme>;
