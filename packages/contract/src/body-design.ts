/**
 * Body designs (spec #27, "Body design model"): a Template's email arranged from Elements, one
 * draft per Template. The text an Element shows isn't in the design: a text, a button's label and
 * an image's alt are Element Slots, Slots named `{elementId}.{prop}` and stored with the
 * Template's other Slots, so locales apply unchanged.
 */
import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";
import { ValueSource } from "./resolved-value.ts";
import type { ElementType } from "./element-type.ts";
import { TemplateKey } from "./template.ts";
import { MAX_TEXT_SIZE, MIN_TEXT_SIZE } from "./text-content.ts";
import { MAX_EMAIL_WIDTH } from "./theme.ts";

/** The only Body design format so far. */
export const BODY_DESIGN_VERSION = 1;

/** At most this many Elements in one design, containers included. */
export const MAX_ELEMENTS = 200;
/** Elements nest at most this deep: a top-level Element is at depth 1. */
export const MAX_DEPTH = 4;
/** A design's JSON is at most this many bytes (UTF-8). */
export const MAX_DESIGN_BYTES = 64 * 1024;

export { ELEMENT_TYPES, type ElementType } from "./element-type.ts";

const ELEMENT_ID_SOURCE = "el_[A-Za-z0-9]{1,32}";
const ELEMENT_ID = new RegExp(`^${ELEMENT_ID_SOURCE}$`);

/** An Element's stable ID: `el_` and 1-32 letters or digits. It names the Element's Slots. */
export const ElementId = z
  .string()
  .regex(ELEMENT_ID, "Use an Element ID like el_a1b2c3: el_ and 1-32 letters or digits")
  .openapi({ example: "el_a1b2c3" });

/** A new Element ID: `el_` and 10 random letters or digits, made by the editor and the API alike. */
export function newElementId(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return `el_${Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("")}`;
}

/** The Element Slot each Element type has, by type: the Slot is `{elementId}.{prop}`. */
export const ELEMENT_SLOT_PROPS = {
  text: "text",
  button: "label",
  image: "alt",
  html: "html",
} as const;
export type ElementSlotProp = (typeof ELEMENT_SLOT_PROPS)[keyof typeof ELEMENT_SLOT_PROPS];

/** An Element Slot's name: `el_a1b2c3.text`, `el_a1b2c3.label`, `el_a1b2c3.alt` or `el_a1b2c3.html`. */
export const ELEMENT_SLOT_NAME = new RegExp(
  `^${ELEMENT_ID_SOURCE}\\.(${Object.values(ELEMENT_SLOT_PROPS).join("|")})$`,
);

/**
 * The text a new Element starts with, in en-US (where every Slot needs a value): other locales
 * fall back to it until written.
 */
export const ELEMENT_STARTING_TEXT: Partial<Record<ElementType, string>> = {
  text: "Write your text here.",
  button: "Button",
  html: "<p>Your HTML here.</p>",
};

/**
 * The Slot that, when written, is a Template's plain-text part in place of the one generated
 * from its HTML (ADR 0049). Liquid, like any Slot; no Layout places it.
 */
export const PLAIN_TEXT_SLOT = "plainText";

/** The Element Slot prop an Element type has (`text`, `label`, `alt`); undefined for the rest. */
export function elementSlotPropOf(type: ElementType): ElementSlotProp | undefined {
  return (ELEMENT_SLOT_PROPS as Partial<Record<ElementType, ElementSlotProp>>)[type];
}

/** An Element's Element Slot (`el_a1b2c3.text`), or undefined when its type has none. */
export function elementSlotOf(element: { id: string; type: ElementType }): string | undefined {
  const prop = elementSlotPropOf(element.type);
  return prop && elementSlotName(element.id, prop);
}

/** The prop an Element Slot names (`text`, `label`, `alt`), or undefined for other Slots. */
export function elementSlotProp(slot: string): ElementSlotProp | undefined {
  return ELEMENT_SLOT_NAME.test(slot)
    ? (slot.slice(slot.indexOf(".") + 1) as ElementSlotProp)
    : undefined;
}

export function elementSlotName(elementId: string, prop: ElementSlotProp): string {
  return `${elementId}.${prop}`;
}

/** The Element an Element Slot belongs to, or undefined when `slot` isn't an Element Slot. */
export function elementOfSlot(slot: string): string | undefined {
  return ELEMENT_SLOT_NAME.test(slot) ? slot.slice(0, slot.indexOf(".")) : undefined;
}

/**
 * The Brand's colours an Element's colour can be bound to (ADR 0049): `theme.primaryColor`
 * compiles to the Theme's primary colour, so a Brand change reaches every Element bound to it at
 * the next publish, and a common Template's design shows each Workspace's.
 */
export const THEME_COLOURS = [
  "theme.primaryColor",
  "theme.textColor",
  "theme.backgroundColor",
  "theme.cardColor",
] as const;
export type ThemeColour = (typeof THEME_COLOURS)[number];

/** Whether an Element's colour is a Brand binding (`theme.primaryColor`), not a colour of its own. */
export function isThemeColour(value: string | undefined): value is ThemeColour {
  return (THEME_COLOURS as readonly (string | undefined)[]).includes(value);
}

/**
 * The Brand's images an image's picture or a section's background image can be bound to (spec
 * #50: "a colour or image on any Element can be Brand"): `theme.logoUrl` compiles to the Theme's
 * logo at each publish, and with no logo in the Theme the image (or background) shows nothing.
 */
export const THEME_IMAGES = ["theme.logoUrl"] as const;
export type ThemeImage = (typeof THEME_IMAGES)[number];

/** Whether an image's address is a Brand binding (`theme.logoUrl`), not an address of its own. */
export function isThemeImage(value: string | undefined): value is ThemeImage {
  return (THEME_IMAGES as readonly (string | undefined)[]).includes(value?.trim());
}

/**
 * An Element's colour: hex (`#1a73e8`, `#fff`), hex with transparency (`#1a73e880`, sent as
 * `rgba()`), `transparent`, as an outline button's fill, or one of the Brand's colours
 * (`theme.primaryColor`, `THEME_COLOURS`). Outlook on Windows doesn't read `rgba()`, so there a
 * colour with transparency isn't drawn at all (text takes the mail app's colour, a background
 * none); keep text colours opaque. Gmail, Apple Mail, and Outlook on the web and Mac show it.
 * `transparent` works everywhere. The Theme's colours stay plain hex.
 */
const Color = z
  .string()
  .regex(
    /^(#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|transparent|theme\.(primaryColor|textColor|backgroundColor|cardColor))$/,
    "Use a hex colour like #1a73e8, one with transparency like #1a73e880, transparent, or a Theme colour (theme.primaryColor, theme.textColor, theme.backgroundColor or theme.cardColor)",
  )
  .openapi({ example: "#1a73e8" });

/** One side of a padding: whole pixels without a leading zero (`16px`, `0px`), or a bare `0`. */
const PADDING_SIDE = "(?:0|0px|[1-9]\\d{0,2}px)";

/**
 * CSS padding in pixels, one to four values as CSS orders them (top, right, bottom, left):
 * `16px`, `8px 16px`, `0 20px`. A side can be a bare `0`, which compile writes as `0px`; any other
 * number needs `px`, and none has a leading zero (`05px`).
 */
const Padding = z
  .string()
  .regex(
    new RegExp(`^${PADDING_SIDE}( ${PADDING_SIDE}){0,3}$`),
    "Use padding in pixels, like 16px, 8px 16px or 0 20px",
  )
  .openapi({ example: "16px 24px" });

const Align = z.enum(["left", "center", "right"]);

/** A Liquid URL: Liquid-checked like a Slot at publish, where an image's must be https. */
const Url = z.string().min(1).max(2048);

/**
 * Style props every Element has. Each one absent takes the Theme's value (or the Layout's), so a
 * design stays on brand unless an Element overrides it.
 */
const boxStyle = {
  padding: Padding.optional(),
  align: Align.optional(),
  backgroundColor: Color.optional(),
};

/** One font name: quoted (`"SF Pro Display"`), or unquoted words (`Helvetica Neue`, `sans-serif`). */
const FONT_NAME = `(?:"[\\p{L}\\p{N} _-]+"|'[\\p{L}\\p{N} _-]+'|[\\p{L}\\p{N}_-]+(?: [\\p{L}\\p{N}_-]+)*)`;

/**
 * A CSS font list: font names separated by commas, as `font-family` takes them. Nothing else, so
 * it can't end the style it lands in (`;`, `}`), open markup (`<`), escape (`\`), load a URL or
 * leave a quote open.
 */
export const FontFamily = z
  .string()
  .max(200, "A font list is at most 200 characters")
  .regex(
    new RegExp(`^\\s*${FONT_NAME}\\s*(?:,\\s*${FONT_NAME}\\s*)*$`, "u"),
    `Use a font list like "SF Pro Display", Arial, sans-serif: font names, each in quotes or without, separated by commas`,
  )
  .openapi({ example: `"SF Pro Display", Arial, sans-serif` });

/** The font weights text can take: light, regular, medium, semibold and bold. */
export const FONT_WEIGHTS = [300, 400, 500, 600, 700] as const;

/** A whole number of pixels from `min` to `max`. */
const pixels = (min: number, max: number) => z.number().int().min(min).max(max);

/**
 * Text's typography. Each one absent takes the Layout's body `<mj-text>` value, else the
 * Theme's (`fontFamily`), else MJML's.
 */
const typography = {
  /** In pixels. */
  fontSize: pixels(MIN_TEXT_SIZE, MAX_TEXT_SIZE).optional(),
  fontWeight: z.literal(FONT_WEIGHTS).optional(),
  /** In pixels. */
  lineHeight: pixels(8, 100).optional(),
  /** In pixels, to one decimal: -0.5 tightens, 1.5 spaces the letters out. */
  letterSpacing: z
    .number()
    .min(-2)
    .max(10)
    .refine(
      (value) => Math.abs(value * 10 - Math.round(value * 10)) < 1e-9,
      "Letter spacing is in pixels to one decimal, like 0.5",
    )
    .optional(),
  fontFamily: FontFamily.optional(),
};

/** The most space a text can leave between its paragraphs, in pixels. */
export const MAX_PARAGRAPH_SPACING = 40;

/**
 * The paragraph spacings the designer offers by name, in pixels (docs/adr/0089); with none set
 * a text keeps the mail app's own: about 13 px above and below every paragraph.
 */
export const PARAGRAPH_SPACINGS = { tight: 6, roomy: 20 } as const;

export const TextElement = z
  .strictObject({
    id: ElementId,
    type: z.literal("text"),
    style: z
      .strictObject({
        ...boxStyle,
        color: Color.optional(),
        ...typography,
        /**
         * The space between its paragraphs (and headings and lists) in pixels, with none above
         * the first or below the last: the text's own padding is then all the space around it,
         * so with a padding of 0 it touches the block above and below. Absent: every paragraph
         * keeps the 13 px above and below it that MJML gives it (docs/adr/0089).
         */
        paragraphSpacing: pixels(0, MAX_PARAGRAPH_SPACING).optional(),
        /**
         * Whether its links are underlined: absent, as the Brand says (the Theme's
         * `linkUnderline`, docs/adr/0095).
         */
        linkUnderline: z.boolean().optional(),
        /**
         * Its size on phones (screens under 480px), its line height and headings in proportion.
         * Absent: `phoneTextSize` of its own size (docs/adr/0104).
         */
        phoneFontSize: pixels(MIN_TEXT_SIZE, MAX_TEXT_SIZE).optional(),
      })
      .optional(),
  })
  .openapi("TextElement");

export const ButtonElement = z
  .strictObject({
    id: ElementId,
    type: z.literal("button"),
    url: Url,
    style: z
      .strictObject({
        ...boxStyle,
        /** `transparent` with a border makes an outline button. */
        buttonColor: Color.optional(),
        textColor: Color.optional(),
        /** Corner radius in pixels; half the button's height or more is a pill. */
        borderRadius: pixels(0, 100).optional(),
        /** Absent with a border width: the Theme's `primaryColor`. */
        borderColor: Color.optional(),
        /** In pixels; 0 is no border. Absent: 1 with a border colour, else no border. */
        borderWidth: pixels(0, 10).optional(),
        /** The column's whole width; absent, as wide as its label. */
        fullWidth: z.boolean().optional(),
        /**
         * Its width in pixels, border included, and never wider than its column (docs/adr/0096).
         * Absent, as wide as its label; `fullWidth` wins over it.
         */
        width: pixels(1, MAX_EMAIL_WIDTH).optional(),
        /** The label's size in pixels; absent, MJML's 13. */
        fontSize: typography.fontSize,
        fontWeight: typography.fontWeight,
        letterSpacing: typography.letterSpacing,
        /** The label's font; absent, the Theme's. */
        fontFamily: typography.fontFamily,
        /**
         * Between the label and the button's edge; absent, MJML's `10px 25px`. Its top and bottom
         * make the button's height: the label's line and that much above and below it.
         */
        innerPadding: Padding.optional(),
      })
      .optional(),
  })
  .openapi("ButtonElement");

export const ImageElement = z
  .strictObject({
    id: ElementId,
    type: z.literal("image"),
    src: Url,
    /** Where clicking the image goes. */
    href: Url.optional(),
    /** In pixels; absent, the column's width. At most the widest an email can be. */
    width: z.number().int().min(1).max(MAX_EMAIL_WIDTH).optional(),
    style: z
      .strictObject({
        ...boxStyle,
        /** Corner radius in pixels. */
        borderRadius: pixels(0, 50).optional(),
      })
      .optional(),
  })
  .openapi("ImageElement");

/** How a divider's line is drawn. */
export const LINE_STYLES = ["solid", "dashed", "dotted"] as const;

export const DividerElement = z
  .strictObject({
    id: ElementId,
    type: z.literal("divider"),
    style: z
      .strictObject({
        ...boxStyle,
        color: Color.optional(),
        /** In pixels. */
        thickness: z.number().int().min(1).max(10).optional(),
        /** Absent: `solid`. */
        lineStyle: z.enum(LINE_STYLES).optional(),
      })
      .optional(),
  })
  .openapi("DividerElement");

export const SpacerElement = z
  .strictObject({
    id: ElementId,
    type: z.literal("spacer"),
    /** In pixels. */
    height: z.number().int().min(1).max(200),
  })
  .openapi("SpacerElement");

/** The networks a social icon can link to; `custom` is any other, with its own image. */
export const SOCIAL_NETWORKS = [
  "facebook",
  "instagram",
  "x",
  "youtube",
  "tiktok",
  "linkedin",
  "pinterest",
  "whatsapp",
  "threads",
  "custom",
] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];

/** Each network's name, as its icon's alt text and in the designer. */
export const SOCIAL_NETWORK_NAMES: Record<SocialNetwork, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  x: "X",
  youtube: "YouTube",
  tiktok: "TikTok",
  linkedin: "LinkedIn",
  pinterest: "Pinterest",
  whatsapp: "WhatsApp",
  threads: "Threads",
  custom: "Custom",
};

/**
 * The networks with no icon of their own: the icon is the item's `src`. The others get the white
 * icons MJML uses (hosted over https by Mailjet, on the network's colour) unless they give one.
 */
export const SOCIAL_NETWORKS_WITHOUT_ICONS: ReadonlySet<SocialNetwork> = new Set([
  "whatsapp",
  "custom",
]);

const SocialLink = z
  .string({ error: "Each social icon needs a link (href)" })
  .min(1, "Each social icon needs a link (href)")
  .max(2048);

/**
 * One icon of a social row. `href` (Liquid allowed) is where it links, checked at publish like a
 * button's URL: https, mailto: or tel:. `src` is its image, which must be absolute https: needed
 * for `custom` and `whatsapp`, which have no icon of their own, and for the rest it replaces
 * theirs. `alt` is read out for it (for the others, the network's name, `SOCIAL_NETWORK_NAMES`);
 * a `custom` icon needs one. It isn't an Element Slot, so it's the same in every locale.
 */
export const SocialItem = z
  .strictObject({
    network: z.enum(SOCIAL_NETWORKS),
    href: SocialLink,
    src: Url.optional(),
    alt: z.string().trim().min(1).max(100).optional(),
  })
  .openapi("SocialItem");
export type SocialItem = z.infer<typeof SocialItem>;

/** The fewest and most icons a social row has. */
export const MIN_SOCIAL_ITEMS = 1;
export const MAX_SOCIAL_ITEMS = 8;

/**
 * A row of linked icons (`<mj-social>`): the networks the Workspace is on. It has no text, so no
 * Element Slots.
 */
export const SocialElement = z
  .strictObject({
    id: ElementId,
    type: z.literal("social"),
    items: z
      .array(SocialItem)
      .min(MIN_SOCIAL_ITEMS, `A social row has at least ${MIN_SOCIAL_ITEMS} icon`)
      .max(MAX_SOCIAL_ITEMS, `A social row has at most ${MAX_SOCIAL_ITEMS} icons`),
    style: z
      .strictObject({
        ...boxStyle,
        /** Each icon's width and height in pixels; absent, 20. */
        iconSize: pixels(12, 64).optional(),
        /** Space around each icon in pixels, so two icons are twice it apart; absent, 4. */
        iconPadding: pixels(0, 40).optional(),
        /**
         * Behind each icon, in place of the network's colour (MJML's icons are white glyphs on
         * it). Absent: the network's own; none behind an icon with a picture of its own (`src`).
         */
        iconColor: Color.optional(),
      })
      .optional(),
  })
  .openapi("SocialElement");
export type SocialElement = z.infer<typeof SocialElement>;

/** The logo's width in pixels when its Element leaves it out, as the classic Layout had it. */
export const DEFAULT_LOGO_WIDTH = 120;

/**
 * The Brand's logo (the Theme's `logoUrl`) unless `src` names an image of its own,
 * optionally linked. Its alt text is `alt`, else the Brand's sender name: it isn't an Element
 * Slot. With no image (no `src`, and no logo in the Brand) it shows nothing.
 */
export const LogoElement = z
  .strictObject({
    id: ElementId,
    type: z.literal("logo"),
    /** Absent: the Brand's logo. Liquid allowed; it must be absolute https at publish. */
    src: Url.optional(),
    href: Url.optional(),
    /** In pixels; absent, `DEFAULT_LOGO_WIDTH`. */
    width: z.number().int().min(1).max(MAX_EMAIL_WIDTH).optional(),
    alt: z.string().trim().min(1).max(200).optional(),
    style: z.strictObject(boxStyle).optional(),
  })
  .openapi("LogoElement");

/**
 * HTML written by hand, as its Element Slot (`{id}.html`, Liquid allowed): sent as written,
 * except that HTML which runs anything (a `<script>`, an event handler, a `javascript:` URL, an
 * `<iframe>`, `<object>` or `<embed>`) is refused when it's written and at publish.
 */
export const HtmlElement = z
  .strictObject({
    id: ElementId,
    type: z.literal("html"),
    style: z.strictObject(boxStyle).optional(),
  })
  .openapi("HtmlElement");

/** A Saved section's ID: `sec_` and 1-32 letters or digits (docs/adr/0066). */
export const SavedSectionId = z
  .string()
  .regex(
    /^sec_[A-Za-z0-9]{1,32}$/,
    "Use a section ID like sec_a1b2c3: sec_ and 1-32 letters or digits",
  )
  .openapi({ example: "sec_a1b2c3" });

/**
 * A Saved section kept in sync (docs/adr/0066): it shows the section's Elements and their text,
 * as the section has them where the email publishes, so one change to the section reaches every
 * email holding it. It sits at a design's top level, once per design, and has no Element Slots
 * of its own.
 */
export const SyncedElement = z
  .strictObject({
    id: ElementId,
    type: z.literal("synced"),
    sectionId: SavedSectionId,
  })
  .openapi("SyncedElement");

/** A variable of the Template's schema, by its dotted path: `guest.firstName`. */
const VariablePath = z
  .string()
  .regex(
    /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*){0,7}$/,
    "Use a variable path like guest.firstName",
  );

/**
 * When a conditional Element shows its children: when `variable` is set (present, and not
 * false, null or empty), or, with `equals`, when it equals that literal.
 */
export const Condition = z
  .strictObject({
    variable: VariablePath,
    equals: z
      .union([
        z
          .string()
          .max(500)
          // The condition compiles to a Liquid string literal, where these don't stay as typed.
          .regex(
            /^[^"\\\r\n]*$/,
            "A condition's value can't hold a double quote, a backslash or a line break",
          ),
        z.number(),
        z.boolean(),
      ])
      .optional(),
  })
  .openapi("Condition");

/** The most times a repeat shows its Elements: the allowlist's loop limit (packages/render). */
export const MAX_REPEAT_LIMIT = 100;
/** How many times a repeat shows its Elements at most when its `limit` is left out. */
export const DEFAULT_REPEAT_LIMIT = 50;
/** What a repeat calls the item it's showing when its `as` is left out. */
export const DEFAULT_REPEAT_AS = "item";

/** The name a repeat gives each item, as Liquid reads it: `item`, `order`, `line_1`. */
const LoopName = z
  .string()
  .regex(
    /^[A-Za-z_][A-Za-z0-9_]{0,31}$/,
    "Name the item with letters, digits and underscores, starting with a letter, like item",
  );

/** How a section's background image fills it: `cover` crops to fill, `contain` fits it whole, `auto` keeps its own size. */
export const BACKGROUND_SIZES = ["cover", "contain", "auto"] as const;
/** Which part of a section's background image stays in view when it's cropped. */
export const BACKGROUND_POSITIONS = ["center", "top", "bottom"] as const;

/** Where Elements sit when what holds them is taller than they are: a row's columns, a Box's. */
export const VERTICAL_ALIGNS = ["top", "middle", "bottom"] as const;

/** The shortest and tallest a Box with a height of its own can be, in pixels (docs/adr/0102). */
export const MIN_BOX_HEIGHT = 40;
export const MAX_BOX_HEIGHT = 1000;

/**
 * A section's look. All optional: without them a section is the Layout's own section, its
 * Elements inside the Layout's padding.
 */
export const SectionStyle = z
  .strictObject({
    /** Around the section's Elements, inside its background and border. */
    padding: Padding.optional(),
    /** Behind its Elements; with a background image, shown until (or if) the image loads. */
    backgroundColor: Color.optional(),
    /** Liquid allowed, as an image's `src`; it must be absolute https at publish. */
    backgroundImage: Url.optional(),
    /** Absent: `cover`. */
    backgroundSize: z.enum(BACKGROUND_SIZES).optional(),
    /** Absent: `center`. */
    backgroundPosition: z.enum(BACKGROUND_POSITIONS).optional(),
    /** Corner radius in pixels. */
    borderRadius: pixels(0, 50).optional(),
    /** Absent with a border width: the Theme's `primaryColor`. */
    borderColor: Color.optional(),
    /** In pixels; 0 is no border. Absent: 1 with a border colour, else no border. */
    borderWidth: pixels(0, 10).optional(),
    /**
     * The space in pixels on its left and right between the Layout section's edges and the
     * section's box, where the Layout section's background shows: a hero inset in an email card.
     * Absent, a section with a background image runs from edge to edge (its image covers the
     * Layout section's side padding) and one without sits inside that padding. With a background
     * image it needs the Layout's body section directly in `<mj-body>` (ADR 0042). Absent (or 0),
     * one with a colour that starts or ends the card reaches its edge there (`isBand`, ADR 0110).
     */
    margin: pixels(0, 60).optional(),
    /**
     * Its height in pixels, from its top edge to its bottom one, its padding and border included
     * (docs/adr/0102): a banner of a set height. What it holds sits at `verticalAlign` in it,
     * and grows it when it's taller: nothing is cut off. Absent, as tall as what it holds. A
     * section holding columns is as tall as its rows, whatever this says. Not a row's.
     */
    height: pixels(MIN_BOX_HEIGHT, MAX_BOX_HEIGHT).optional(),
    /** Where its Elements sit in a `height` taller than they are; absent, `top`. */
    verticalAlign: z.enum(VERTICAL_ALIGNS).optional(),
  })
  .openapi("SectionStyle");
export type SectionStyle = z.infer<typeof SectionStyle>;

/** Every Element type. Sections, columns, conditionals and repeats hold other Elements. */
export type Element =
  | z.infer<typeof LogoElement>
  | z.infer<typeof HtmlElement>
  | z.infer<typeof TextElement>
  | z.infer<typeof ButtonElement>
  | z.infer<typeof ImageElement>
  | z.infer<typeof DividerElement>
  | z.infer<typeof SpacerElement>
  | z.infer<typeof SocialElement>
  | z.infer<typeof SyncedElement>
  | SectionElement
  | ColumnsElement
  | ConditionalElement
  | RepeatElement;

/**
 * A full-width band of the body with its own background (a colour, an image), corners, border
 * and padding, holding one list of Elements: a hero photo with a name over it, a tinted box. It
 * can hold columns Elements, each a row inside it (docs/adr/0091), but no section, and columns
 * hold none: email nests no deeper.
 */
export interface SectionElement {
  id: string;
  type: "section";
  children: Element[];
  style?: SectionStyle;
  /**
   * True puts it outside the card, on the page (the Theme's `backgroundColor`): the card ends
   * above it and starts again below it, so one at the end of a design is a line under the card
   * and one in the middle makes two cards (docs/adr/0090). Only for a section at a design's top
   * level.
   */
  outside?: boolean;
}

/**
 * A row of 2 to 4 columns, each a list of Elements. Above phone width they sit side by side, at
 * `widths` (percent, one per column, adding up to 100; absent: equal); on a phone they stack,
 * unless `keepSideBySide`.
 */
export interface ColumnsElement {
  id: string;
  type: "columns";
  children: Element[][];
  widths?: number[];
  /**
   * Absent or false: the columns stack on phones, one under the other. True keeps them side by
   * side at their widths on every screen (an `<mj-group>`), for a row of icons or prices.
   */
  keepSideBySide?: boolean;
  /**
   * True: each column is as wide as what's in it, and the columns sit together in the middle of
   * the row, side by side on every screen, its words wrapping in their own column where the row
   * is too narrow (docs/adr/0108): for an icon beside its words. `widths` don't apply then.
   */
  fit?: boolean;
  style?: ColumnsStyle;
}

/** Elements shown only when `condition` holds for the payload. */
export interface ConditionalElement {
  id: string;
  type: "conditional";
  condition: z.infer<typeof Condition>;
  children: Element[];
}

/**
 * Elements shown once for each item of a list in the payload: `variable` is an array the
 * Template's schema declares (checked at publish), and inside, text and URLs read the item as
 * `{{ item.name }}` (or by the name in `as`), and `forloop` as Liquid has it. It shows at most
 * `limit` items (absent: `DEFAULT_REPEAT_LIMIT`, at most `MAX_REPEAT_LIMIT`), and nothing for
 * an empty or missing list.
 */
export interface RepeatElement {
  id: string;
  type: "repeat";
  variable: string;
  /** Absent: `item`. */
  as?: string;
  limit?: number;
  children: Element[];
}

const BoxStyle = z.strictObject(boxStyle);
/** The style props every Element has: padding, alignment and background. */
export type BoxStyle = z.infer<typeof BoxStyle>;

/** The fewest and most columns a columns Element has. */
export const MIN_COLUMNS = 2;
export const MAX_COLUMNS = 4;

/**
 * A columns Element's look. Its `padding` is inside each column, so the gap between two columns
 * is the right padding of one plus the left padding of the next; its background fills each
 * column.
 */
const ColumnsStyle = z.strictObject({
  ...boxStyle,
  /** Absent: `top`. */
  verticalAlign: z.enum(VERTICAL_ALIGNS).optional(),
  /**
   * The row's own look, behind and around all its columns (docs/adr/0091): one background (a
   * colour or an image) for the whole row, so a shorter column leaves no notch, its corners,
   * border, the padding between its edge and its columns, and its margin, the space left and
   * right of it where the card shows. Inside a section only its colour and padding apply: the
   * section is the frame there. With a background image or a margin it needs the Layout's body
   * section directly in `<mj-body>`, as a section's does (ADR 0042).
   */
  row: SectionStyle.omit({ height: true, verticalAlign: true }).openapi("RowStyle").optional(),
});
export type ColumnsStyle = z.infer<typeof ColumnsStyle>;

/** A column's width in percent of the row. */
const ColumnWidth = z
  .number()
  .int("A column's width is a whole percent, like 25")
  .min(5, "A column is at least 5% wide")
  .max(95, "A column is at most 95% wide");

export const Element: z.ZodType<Element> = z
  .lazy(() =>
    z.discriminatedUnion("type", [
      LogoElement,
      HtmlElement,
      TextElement,
      ButtonElement,
      ImageElement,
      DividerElement,
      SpacerElement,
      SocialElement,
      SyncedElement,
      z.strictObject({
        id: ElementId,
        type: z.literal("section"),
        children: z.array(Element),
        style: SectionStyle.optional(),
        outside: z.boolean().optional(),
      }),
      z.strictObject({
        id: ElementId,
        type: z.literal("columns"),
        children: z
          .array(z.array(Element))
          .min(MIN_COLUMNS, `A columns Element has at least ${MIN_COLUMNS} columns`)
          .max(MAX_COLUMNS, `A columns Element has at most ${MAX_COLUMNS} columns`),
        widths: z.array(ColumnWidth).optional(),
        keepSideBySide: z.boolean().optional(),
        fit: z.boolean().optional(),
        style: ColumnsStyle.optional(),
      }),
      z.strictObject({
        id: ElementId,
        type: z.literal("conditional"),
        condition: Condition,
        children: z.array(Element),
      }),
      z.strictObject({
        id: ElementId,
        type: z.literal("repeat"),
        variable: VariablePath,
        as: LoopName.optional(),
        limit: z
          .number()
          .int()
          .min(1, "A repeat shows its Elements at least once")
          .max(MAX_REPEAT_LIMIT, `A repeat shows its Elements at most ${MAX_REPEAT_LIMIT} times`)
          .optional(),
        children: z.array(Element),
      }),
    ]),
  )
  .openapi("Element");

/**
 * The lists of Elements an Element holds: a column each for columns, one for a section, a
 * conditional or a repeat.
 */
export function childLists(element: Element): Element[][] {
  if (element.type === "columns") return element.children;
  if (element.type === "section" || element.type === "conditional" || element.type === "repeat") {
    return [element.children];
  }
  return [];
}

/** Calls `visit` on every Element, depth first in order, with its depth (top level: 1). */
export function walkElements(
  elements: readonly Element[],
  visit: (element: Element, depth: number) => void,
  depth = 1,
): void {
  for (const element of elements) {
    visit(element, depth);
    for (const list of childLists(element)) walkElements(list, visit, depth + 1);
  }
}

/** Every Element Slot a design's Elements have, in Element order. */
export function elementSlots(design: BodyDesign): string[] {
  const slots: string[] = [];
  walkElements(design.elements, (element) => {
    const slot = elementSlotOf(element);
    if (slot) slots.push(slot);
  });
  return slots;
}

/** What changed between two versions of one design, by Element ID, each list in design order. */
export interface ElementChanges {
  /** In `after` only. */
  added: string[];
  /** In `before` only. */
  removed: string[];
  /**
   * In both, in another list (another column, conditional or the top level), or out of order
   * with the Elements that stayed in its list.
   */
  moved: string[];
  /** In both, with other props (style, URL, condition, number of columns). */
  changed: string[];
}

/**
 * The Element-level changes from `before` to `after`; either may be null (no design). The
 * Elements that keep their place are the longest run, in order, of those that stay in the same
 * list, so moving one Element names that one, not every Element it passed.
 */
export function diffBodyDesigns(
  before: BodyDesign | null,
  after: BodyDesign | null,
): ElementChanges {
  const was = placements(before);
  const now = placements(after);
  const changes: ElementChanges = { added: [], removed: [], moved: [], changed: [] };
  for (const [id] of was) if (!now.has(id)) changes.removed.push(id);

  const stayed = new Set<string>();
  const lists = new Set([...now.values()].map((placement) => placement.list));
  for (const list of lists) {
    const ids = (design: Map<string, Placement>) =>
      [...design.keys()].filter((id) => was.get(id)?.list === list && now.get(id)?.list === list);
    for (const id of longestCommonRun(ids(was), ids(now))) stayed.add(id);
  }
  for (const [id, placement] of now) {
    const old = was.get(id);
    if (!old) {
      changes.added.push(id);
      continue;
    }
    if (!stayed.has(id)) changes.moved.push(id);
    if (old.props !== placement.props) changes.changed.push(id);
  }
  return changes;
}

/** Where an Element sits (its list: parent ID and column, or the top level) and its own props. */
interface Placement {
  list: string;
  props: string;
}

/** Every Element of a design by ID, in design order. */
function placements(design: BodyDesign | null): Map<string, Placement> {
  const found = new Map<string, Placement>();
  const visit = (elements: readonly Element[], list: string) => {
    for (const element of elements) {
      const { children: _children, ...props } = element as Element & { children?: unknown };
      const shape =
        element.type === "columns" ? { ...props, columns: element.children.length } : props;
      found.set(element.id, { list, props: JSON.stringify(sortKeys(shape)) });
      childLists(element).forEach((children, column) => visit(children, `${element.id}/${column}`));
    }
  };
  visit(design?.elements ?? [], "");
  return found;
}

/** A design (or any JSON value) as JSON with sorted keys, so two equal designs compare equal. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

/** A JSON value with its object keys sorted, so key order never reads as a change. */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.keys(value)
      .toSorted()
      .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
  );
}

/** The longest common subsequence of two lists of distinct IDs. */
function longestCommonRun(a: readonly string[], b: readonly string[]): string[] {
  const lengths = Array.from({ length: a.length + 1 }, () => Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i]![j] =
        a[i] === b[j]
          ? lengths[i + 1]![j + 1]! + 1
          : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
    }
  }
  const run: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      run.push(a[i]!);
      i++;
      j++;
    } else if (lengths[i + 1]![j]! >= lengths[i]![j + 1]!) i++;
    else j++;
  }
  return run;
}

/** Every Element ID in a design. */
export function elementIds(design: BodyDesign): Set<string> {
  const ids = new Set<string>();
  walkElements(design.elements, (element) => ids.add(element.id));
  return ids;
}

/**
 * What a design is on phones (docs/adr/0109): `fit`, the phone rule shrinks its big text and wide
 * side padding (docs/adr/0104), as with none said; `keep`, it keeps its sizes and spacing, and only
 * a Text's own phone size changes anything.
 */
export const DESIGN_PHONES = ["fit", "keep"] as const;
export type DesignPhones = (typeof DESIGN_PHONES)[number];

/**
 * A Template's Body design: `{ version: 1, elements, phones? }`. IDs are unique within it, and it
 * holds at most `MAX_ELEMENTS` Elements, `MAX_DEPTH` deep, in `MAX_DESIGN_BYTES` of JSON.
 */
export const BodyDesign = z
  .strictObject({
    version: z.literal(BODY_DESIGN_VERSION),
    elements: z.array(Element),
    phones: z.enum(DESIGN_PHONES).optional(),
  })
  .superRefine((design, context) => {
    const seen = new Set<string>();
    const synced = new Set<string>();
    let count = 0;
    let deepest = 0;
    walkElements(design.elements, (element, depth) => {
      count++;
      deepest = Math.max(deepest, depth);
      const refused = elementProblem(element);
      if (refused) context.addIssue({ code: "custom", message: refused });
      if (element.type === "section" && element.outside && depth > 1) {
        context.addIssue({
          code: "custom",
          message: `Element "${element.id}" is a section outside the card inside another Element: only a section at the top level can be outside the card`,
        });
      }
      if (element.type === "synced") {
        const problem = syncedProblem(element, depth, synced);
        if (problem) context.addIssue({ code: "custom", message: problem });
        synced.add(element.sectionId);
      }
      if (seen.has(element.id)) {
        context.addIssue({
          code: "custom",
          message: `Element ID "${element.id}" is used twice; each Element needs its own`,
        });
      }
      seen.add(element.id);
    });
    const nested = (elements: readonly Element[], inside: RowElementType | undefined): void => {
      for (const element of elements) {
        const refused = inside && nestedRowMessage(element, inside);
        if (refused) context.addIssue({ code: "custom", message: refused });
        const row =
          element.type === "columns" || element.type === "section" ? element.type : inside;
        for (const list of childLists(element)) nested(list, row);
      }
    };
    nested(design.elements, undefined);
    if (count > MAX_ELEMENTS) {
      context.addIssue({
        code: "custom",
        message: tooManyElements(count),
      });
    }
    if (deepest > MAX_DEPTH) {
      context.addIssue({
        code: "custom",
        message: tooDeep(deepest),
      });
    }
    const bytes = new TextEncoder().encode(JSON.stringify(design)).length;
    if (bytes > MAX_DESIGN_BYTES) {
      context.addIssue({
        code: "custom",
        message: `A Body design is at most ${MAX_DESIGN_BYTES / 1024} KB of JSON; this one is ${Math.ceil(bytes / 1024)} KB`,
      });
    }
  })
  .openapi("BodyDesign");

export type BodyDesign = z.infer<typeof BodyDesign>;

/**
 * What's wrong with one Element that its props can't say on their own, or undefined: a columns
 * Element's widths must be one per column and add up to 100 (and none when it fits its columns
 * to their content), and a social icon without one of
 * its own needs an image, and a custom one alt text.
 */
function elementProblem(element: Element): string | undefined {
  if (element.type === "social") {
    for (const [index, item] of element.items.entries()) {
      const icon = `Element "${element.id}"'s icon ${index + 1} (${item.network})`;
      if (SOCIAL_NETWORKS_WITHOUT_ICONS.has(item.network) && item.src === undefined) {
        return `${icon} needs an icon image URL (src)`;
      }
      if (item.network === "custom" && item.alt === undefined)
        return `${icon} needs alt text (alt)`;
    }
  }
  if (element.type === "columns" && element.fit && element.widths) {
    return `Element "${element.id}" fits its columns to their content: give it widths or fit, not both`;
  }
  if (element.type === "columns" && element.widths) {
    const { widths, children } = element;
    if (widths.length !== children.length) {
      return `Element "${element.id}" has ${children.length} columns but ${widths.length} widths: give one width per column, or none for equal widths`;
    }
    const total = widths.reduce((sum, width) => sum + width, 0);
    if (total !== 100) {
      return `Element "${element.id}"'s column widths add up to ${total}%: they must add up to 100%`;
    }
  }
  return undefined;
}

/**
 * Why a synced Element can't be where it is, or undefined: it sits at the top level, and a
 * design holds each Saved section synced once (`seen`: the sections already met).
 */
function syncedProblem(
  element: z.infer<typeof SyncedElement>,
  depth: number,
  seen: ReadonlySet<string>,
): string | undefined {
  if (depth > 1) {
    return `Element "${element.id}" is a synced section inside another Element: synced sections sit at the top level`;
  }
  if (seen.has(element.sectionId)) {
    return `Section "${element.sectionId}" is synced twice in this design: add it once, or add a copy`;
  }
  return undefined;
}

/** The Saved sections a design holds synced, in design order. */
export function syncedSections(design: BodyDesign): string[] {
  return design.elements.flatMap((element) =>
    element.type === "synced" ? [element.sectionId] : [],
  );
}

/**
 * Whether `element` is a band (docs/adr/0110): a Box on the card, or columns with a row look,
 * that has a background colour and neither a margin (which insets it) nor a background image
 * (which covers the card's padding already). One that starts the card reaches the card's top
 * edge, and one that ends it the bottom edge: the card's padding on that side goes.
 */
export function isBand(element: Element | undefined): boolean {
  const style =
    element?.type === "section" && element.outside !== true
      ? element.style
      : element?.type === "columns"
        ? element.style?.row
        : undefined;
  return (
    style?.backgroundColor !== undefined &&
    !style.backgroundImage?.trim() &&
    (style.margin ?? 0) === 0
  );
}

/** The Elements that are rows of the email of their own: an MJML section each. */
export type RowElementType = "columns" | "section";

/**
 * Why `element` can't be inside a `row` (the nearest one around it, conditionals between
 * included), or undefined: a section holds columns (each a row inside it, docs/adr/0091), but
 * email nests no deeper, so columns hold neither, and a section holds no section.
 */
export function nestedRowMessage(element: Element, row: RowElementType): string | undefined {
  if (element.type === "columns") {
    return row === "columns"
      ? `Element "${element.id}" is a columns Element inside columns: email can't nest columns`
      : undefined;
  }
  if (element.type === "section") {
    return `Element "${element.id}" is a section inside ${row === "columns" ? "columns" : "a section"}: email can't nest sections`;
  }
  return undefined;
}

/**
 * Why `value` (a design as sent, not parsed yet) is over the Element or depth limit, or
 * undefined. `BodyDesign` checks the same limits, but only after parsing every Element
 * recursively; this walks without recursion, so a design nested thousands deep is refused before
 * anything parses it.
 */
export function designShapeProblem(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const top = (value as { elements?: unknown }).elements;
  if (!Array.isArray(top)) return undefined;
  let count = 0;
  let deepest = 0;
  const pending: { elements: unknown[]; depth: number }[] = [{ elements: top, depth: 1 }];
  for (let next = pending.pop(); next; next = pending.pop()) {
    for (const element of next.elements) {
      count++;
      deepest = Math.max(deepest, next.depth);
      const children =
        typeof element === "object" && element !== null
          ? (element as { children?: unknown }).children
          : undefined;
      if (!Array.isArray(children)) continue;
      // A columns Element holds lists of Elements; a conditional, Elements.
      const lists = children.length > 0 && children.every(Array.isArray) ? children : [children];
      for (const list of lists) {
        pending.push({ elements: list as unknown[], depth: next.depth + 1 });
      }
    }
  }
  if (deepest > MAX_DEPTH) return tooDeep(deepest);
  if (count > MAX_ELEMENTS) return tooManyElements(count);
  return undefined;
}

function tooManyElements(count: number): string {
  return `A Body design holds at most ${MAX_ELEMENTS} Elements; this one has ${count}`;
}

function tooDeep(depth: number): string {
  return `Elements nest at most ${MAX_DEPTH} deep in a Body design; this one goes ${depth} deep`;
}

const keyParam = z.object({ key: TemplateKey });

const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});

const notFound = json("No such Template in this Workspace.", ErrorBody);

/**
 * A Template's Body design (drafts included). `design` is null and `source` is `default` when
 * the Workspace has none: the Template's body is then the classic `body` Slot.
 */
export const ResolvedBodyDesign = z
  .object({ design: BodyDesign.nullable(), source: ValueSource })
  .openapi("ResolvedBodyDesign");

/**
 * The design as the writer last read or saved it, or null for none. When given and the stored
 * design is another, the write is refused (409 `conflict`): someone else changed it since, and
 * writing the whole design would drop their Elements. Omit it to write regardless.
 */
export const DesignReplaces = BodyDesign.nullable().optional().openapi({
  description:
    "The design as last read or saved (null: none). A write over another answers 409 `conflict`.",
});

export const getBodyDesign = createRoute({
  method: "get",
  path: "/v1/templates/{key}/body-design",
  summary: "A Template's Body design (drafts included)",
  request: { params: keyParam },
  responses: {
    200: json("The Body design (null when the Template has none).", ResolvedBodyDesign),
    404: notFound,
  },
});

export const setBodyDesign = createRoute({
  method: "put",
  path: "/v1/templates/{key}/body-design",
  summary:
    "Set a Template's Body design (draft until the next publish). Element Slots whose Elements the design no longer has are removed.",
  request: {
    params: keyParam,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({ design: BodyDesign, replaces: DesignReplaces }),
        },
      },
    },
  },
  responses: {
    200: json(
      "The stored draft design.",
      z.object({
        template: TemplateKey,
        design: BodyDesign,
        state: z.literal("draft"),
        /** The Element Slots the write removed, as draft paths (`templates/{key}/slots/...`). */
        removedSlots: z.array(z.string()),
      }),
    ),
    400: json("The design isn't valid, or is over a limit.", ErrorBody),
    404: notFound,
    409: json(
      "`locked`: the write changes an Element the Account Locked in this common Template (docs/adr/0067). `conflict`: the design isn't the one `replaces` names any more.",
      ErrorBody,
    ),
  },
});

export const clearBodyDesign = createRoute({
  method: "delete",
  path: "/v1/templates/{key}/body-design",
  summary:
    "Remove a Template's Body design, so its body is the classic `body` Slot again. Its Element Slots are removed.",
  request: { params: keyParam },
  responses: {
    204: { description: "Cleared (also when there was no design)." },
    404: notFound,
    409: json(
      "`locked`: the design holds Elements the Account Locked in this common Template.",
      ErrorBody,
    ),
  },
});

export type ResolvedBodyDesign = z.infer<typeof ResolvedBodyDesign>;
