import {
  emailColour,
  isThemePixelField,
  THEME_COLOUR_FIELDS,
  THEME_PIXEL_FIELDS,
  type ThemeField,
  type ThemePixelField,
} from "@livery/contract";

/** Fields that hold a colour, shown with a swatch of it. */
export const COLOURS: ReadonlySet<ThemeField> = new Set(THEME_COLOUR_FIELDS);

/**
 * What the email's width and the card's frame are until a Theme sets them (compile's
 * `DEFAULT_THEME`, docs/adr/0088, docs/adr/0090): the Account's form and the sample email show
 * them for a field that's empty.
 */
export const FRAME_DEFAULTS: Readonly<Record<ThemePixelField | "cardBorderColor", string>> = {
  emailWidth: "600",
  cardRadius: "0",
  cardBorderWidth: "0",
  cardBorderColor: "#e5e7eb",
  cardPadding: "20",
  cardMargin: "0",
};

/** `pixels` as a pixel field takes it: a whole number, no less than its least nor more than its most. */
export function clampedPixels(field: ThemePixelField, pixels: number): number {
  const { min, max } = THEME_PIXEL_FIELDS[field];
  return Math.min(max, Math.max(min, Math.round(pixels)));
}

/** Whether `text` is a whole number of pixels the field takes, written as the API wants it. */
function isPixels(field: ThemePixelField, text: string): boolean {
  const { min, max } = THEME_PIXEL_FIELDS[field];
  return /^(0|[1-9]\d{0,3})$/.test(text) && Number(text) >= min && Number(text) <= max;
}

/** Theme fields that hold an image URL. */
export const IMAGE_FIELDS: ReadonlySet<ThemeField> = new Set(["logoUrl", "headerImageUrl"]);

const ADDRESSES: ReadonlySet<ThemeField> = new Set(["senderAddress", "replyTo"]);
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

/** Why a Theme value can't be published, by kind; the dashboard words it. */
export type ThemeValueIssue = "colour" | "email" | "url" | "oneLine" | "pixels" | "onOff";

/**
 * Why a value can't be published, if it can't: the API or the publish checks would refuse it, so
 * it isn't saved, and the field says so. A colour is one emails can be built with (`emailColour`,
 * the API's own check: fewer than a browser draws), and the email's width and the card's frame
 * are whole pixels in their range. Elsewhere Liquid (`{{ … }}`) is left to the checks.
 */
export function themeValueIssue(field: ThemeField, value: string): ThemeValueIssue | undefined {
  const text = value.trim();
  if (text === "") return undefined;
  if (isThemePixelField(field)) return isPixels(field, text) ? undefined : "pixels";
  if (COLOURS.has(field)) return emailColour(text) === undefined ? "colour" : undefined;
  if (field === "linkUnderline") return text === "on" || text === "off" ? undefined : "onOff";
  if (text.includes("{{")) return undefined;
  if (ADDRESSES.has(field) && !EMAIL.test(text)) return "email";
  if (IMAGE_FIELDS.has(field) && !/^https?:\/\/\S+$/.test(text)) return "url";
  if (field === "senderName" && /[\r\n]/.test(value)) return "oneLine";
  return undefined;
}

/** The hue of an RGB colour (0-1 channels) in degrees, `max` and `d` its largest channel and range. */
function warmHue(r: number, g: number, b: number, max: number, d: number): number {
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

/** A colour in a word or two, as a person would say it: "purple", "dark blue", "grey". */
export function colourName(value: string | undefined): string | undefined {
  const hex = /^#([0-9a-f]{6})$/i.exec(value?.trim() ?? "")?.[1];
  if (!hex) return undefined;
  const [r, g, b] = [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (l < 0.1) return "black";
  const warm = d === 0 ? undefined : warmHue(r, g, b, max, d);
  // A warm near-white is cream, not white (#fdf6ec); a dark orange is brown (#8a4a1c).
  if (l > 0.88 && s > 0.35 && warm !== undefined && warm >= 20 && warm < 65) return "cream";
  // Only what looks white beside white: Livery's default background (#f3f4f6) is a light grey.
  if (l > 0.97) return "white";
  if (l < 0.42 && s >= 0.15 && warm !== undefined && warm >= 10 && warm < 45) {
    return l < 0.2 ? "dark brown" : "brown";
  }
  // Nearly black with only a tint (Livery's default primary, #1f2937): it looks charcoal, not blue.
  if (l < 0.25 && s < 0.4) return "charcoal";
  const shade = l < 0.3 ? "dark " : l > 0.78 ? "light " : "";
  if (s < 0.15) return `${shade}grey`;
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const hue =
    h < 15
      ? "red"
      : h < 45
        ? "orange"
        : h < 65
          ? "yellow"
          : h < 160
            ? "green"
            : h < 195
              ? "teal"
              : h < 255
                ? "blue"
                : h < 290
                  ? "purple"
                  : h < 335
                    ? "pink"
                    : "red";
  return `${shade}${hue}`;
}
