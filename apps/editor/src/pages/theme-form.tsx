import {
  EMAIL_WIDTHS,
  THEME_FIELDS,
  THEME_PIXEL_FIELDS,
  type ThemeField,
  type ThemePixelField,
} from "@livery/contract";
import { useEffect, useState, type ReactNode } from "react";
import { ChevronRightIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { fontName, INBOX_FONTS } from "../fonts.ts";
import { capitalised } from "../words.ts";
import { clampedPixels, colourName, FRAME_DEFAULTS, themeValueIssue } from "../theme-values.ts";
import { THEME_LABELS as LABELS, THEME_VALUE_ISSUES } from "./theme-labels.ts";

/**
 * The Brand form's parts, shared by a Workspace's Brand (theme-page.tsx) and the Account's
 * (account-theme.tsx, docs/adr/0063): its sections, each field's colour control, and the small
 * email that shows the Brand as inboxes do.
 */

/** Why a value can't be published, if it can't (theme-values.ts), in the dashboard's words. */
export function themeProblem(field: ThemeField, value: string): string | undefined {
  const issue = themeValueIssue(field, value);
  return issue && THEME_VALUE_ISSUES[issue](value.trim(), field);
}

export interface ThemeSectionFields {
  title: string;
  fields: { field: ThemeField; hint?: string }[];
  /** A line of help under the section's fields. */
  note?: string;
}

/**
 * The Brand's fields in sections, each as a manager thinks of it, with what it's for. The Theme's
 * other fields aren't the Brand's: the header image and the footer are blocks of each email's
 * design now (ADR 0049), and the time zone is on Settings.
 */
export const THEME_SECTIONS: ThemeSectionFields[] = [
  {
    title: "Logo",
    fields: [
      {
        field: "logoUrl",
        hint: "Shown at the top of your emails. A wide image on a solid background works best.",
      },
    ],
  },
  {
    title: "Colours",
    fields: [
      {
        field: "primaryColor",
        hint: "Buttons, links, lines and anything a block colours with Primary.",
      },
      { field: "backgroundColor", hint: "The page around your emails." },
      { field: "cardColor", hint: "The card your emails sit on, behind their text and blocks." },
      { field: "textColor", hint: "Text, unless a block has a colour of its own." },
    ],
  },
  {
    // A Text's links (docs/adr/0095); a Button is a button, not a link.
    title: "Links",
    fields: [
      {
        field: "linkColor",
        hint: "The colour of links in your emails' text. Until you pick one, it's your Primary colour. A link whose words you coloured keeps their colour.",
      },
      {
        field: "linkUnderline",
        hint: "Whether links in your emails' text are underlined. A text block can choose otherwise, under Advanced.",
      },
    ],
  },
  {
    // The email's width and the card's frame (docs/adr/0088, docs/adr/0090).
    title: "Size and card",
    fields: [
      {
        field: "emailWidth",
        hint: "How wide your emails are on a computer. Phones always fit them to the screen. Standard suits most emails; Wide suits emails led by images.",
      },
      {
        field: "cardRadius",
        hint: "How rounded the card's corners are. Classic Outlook for Windows shows them square.",
      },
      { field: "cardBorderWidth", hint: "A line around the card." },
      { field: "cardBorderColor", hint: "The colour of the line around the card." },
      {
        field: "cardPadding",
        hint: "The space between the card's top edge and its first block, and between its last block and its bottom edge. At 0, an image can sit flush with the card's edge.",
      },
      {
        field: "cardMargin",
        hint: "How much page background shows around the card: above and below it, and at its sides on narrow screens such as phones.",
      },
    ],
    note: "To put something outside the card, such as an unsubscribe line under it, add a Box to an email and switch on Outside the card.",
  },
  {
    title: "Font",
    fields: [
      {
        field: "fontFamily",
        hint: "Your emails' text. Each of these looks the same in every inbox.",
      },
    ],
  },
  {
    title: "Sender",
    fields: [
      { field: "senderName", hint: "Who your emails are from, as inboxes show it." },
      { field: "senderAddress", hint: "The address they're sent from." },
      { field: "replyTo", hint: "Where replies go when someone answers an email." },
    ],
  },
];

/**
 * The Sender section's fields while Livery sends the emails (built-in sending): they go from
 * Livery's address, or the Workspace's verified domain's, so the only address a manager gives is
 * where replies go (`replyTo`, which falls back to an older `senderAddress`, sender.ts).
 */
export const BUILT_IN_SENDER_FIELDS: readonly ThemeField[] = ["senderName", "replyTo"];

/** Theme fields that aren't the Brand's, so the Brand form never shows them. */
const HIDDEN_THEME_FIELDS: ReadonlySet<ThemeField> = new Set([
  "headerImageUrl",
  "footer",
  "timeZone",
]);

/**
 * The Brand form's sections, with any field the contract gains before the form names it in a
 * "More" section at the end. `only` keeps just those fields (the Account's Theme takes fewer).
 */
export function themeSections(only?: readonly ThemeField[]): ThemeSectionFields[] {
  const listed = new Set(THEME_SECTIONS.flatMap((section) => section.fields.map((f) => f.field)));
  const rest = THEME_FIELDS.filter(
    (field) => !listed.has(field) && !HIDDEN_THEME_FIELDS.has(field),
  ).map((field) => ({ field }));
  const sections =
    rest.length > 0 ? [...THEME_SECTIONS, { title: "More", fields: rest }] : THEME_SECTIONS;
  if (!only) return sections;
  return sections
    .map((section) => ({
      ...section,
      fields: section.fields.filter((f) => only.includes(f.field)),
    }))
    .filter((section) => section.fields.length > 0);
}

/** Fields Livery has a standard value for, which a Brand without one gets. */
export const STANDARD: ReadonlySet<ThemeField> = new Set([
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
  "fontFamily",
  "timeZone",
]);

/** The image fields' labels: the address field under each keeps the full label ("Logo address"). */
const DISPLAY_LABELS: Partial<Record<ThemeField, string>> = {
  logoUrl: "Your logo",
  headerImageUrl: "Header image",
  fontFamily: "Font",
  senderName: "Sender name",
  senderAddress: "Sender address",
  replyTo: "Replies go to",
};

/**
 * The Brand's font, picked by name from the fonts every inbox has (the designer's list), with
 * the font it has until one is picked (`standard`) first. A font set some other way (by a
 * developer) stays among the choices, by its name.
 */
export function FontPicker({
  id,
  value,
  standard,
  describedBy,
  disabled = false,
  onChange,
}: {
  id: string;
  /** The font picked here; "" for none (the standard one). */
  value: string;
  /** The font in effect with none picked here. */
  standard: string | undefined;
  describedBy?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const fonts = INBOX_FONTS.filter(([, stack]) => stack !== standard);
  const other = value !== "" && !fonts.some(([, stack]) => stack === value);
  return (
    <Select
      id={id}
      value={value}
      disabled={disabled}
      aria-describedby={describedBy}
      className="h-9 text-sm"
      style={{ fontFamily: value || standard }}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="" style={{ fontFamily: standard }}>
        {standard ? `${fontName(standard)} (the default)` : "The default"}
      </option>
      {fonts.map(([name, stack]) => (
        <option key={name} value={stack} style={{ fontFamily: stack }}>
          {name}
        </option>
      ))}
      {other && <option value={value}>{fontName(value)}</option>}
    </Select>
  );
}

/** One choice of a few: what the form calls it, and the value it stores. */
interface Choice {
  name: string;
  value: string;
}

/** A few choices in a row, one of them chosen. */
function Choices({
  id,
  labelledBy,
  describedBy,
  options,
  chosen,
  readOnly,
  onChoose,
}: {
  id: string;
  /** The id of the field's label, which names the group. */
  labelledBy: string;
  describedBy?: string;
  options: readonly Choice[];
  chosen: string;
  readOnly: boolean;
  onChoose: (value: string) => void;
}) {
  return (
    // In a narrow place (the designer's side panel) the choices share its width on one row,
    // a little smaller, where they'd otherwise break onto a second. The narrow place is the
    // field's row, an `@container` (a container sized by what's in it would have no width).
    <div
      id={id}
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      className="inline-flex max-w-full flex-wrap rounded-lg bg-muted p-0.5 @max-xs:flex @max-xs:w-full @max-xs:flex-nowrap"
    >
      {options.map((option) => {
        const checked = option.value === chosen;
        return (
          <label
            key={option.value}
            className={cn(
              "relative inline-flex h-8 cursor-pointer items-center rounded-md px-3 text-sm text-muted-foreground transition-[color,background-color,box-shadow] hover:text-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/70 @max-xs:flex-1 @max-xs:justify-center @max-xs:px-1.5 @max-xs:text-[0.8125rem]",
              checked && "bg-background font-medium text-foreground shadow-sm",
              readOnly && "cursor-not-allowed",
            )}
          >
            <input
              type="radio"
              className="absolute inset-0 cursor-pointer opacity-0 disabled:cursor-not-allowed pointer-coarse:-inset-y-1.5"
              name={id}
              value={option.value}
              checked={checked}
              disabled={readOnly}
              onChange={() => onChoose(option.value)}
            />
            {option.name}
          </label>
        );
      })}
    </div>
  );
}

/** How far the − and + beside a number of pixels move it. */
const PIXEL_STEPS: Record<ThemePixelField, number> = {
  emailWidth: 10,
  cardRadius: 2,
  cardBorderWidth: 1,
  cardPadding: 4,
  cardMargin: 4,
};

/**
 * A number of pixels, which only ever gives one the field takes: digits alone can be typed, a
 * number out of range waits (and becomes the nearest one in range on leaving the field), and −
 * and + stop at the least and the most.
 */
function PixelControl({
  id,
  field,
  name,
  value,
  source,
  readOnly,
  describedBy,
  onChange,
}: {
  id: string;
  field: ThemePixelField;
  /** What the number is, for the field's and its buttons' names: "Card corners". */
  name: string;
  /** The number in effect. */
  value: string;
  /** Where it comes from, after it: "set here", "the default". */
  source: string;
  readOnly: boolean;
  describedBy?: string;
  onChange: (value: string) => void;
}) {
  const { min, max } = THEME_PIXEL_FIELDS[field];
  const [draft, setDraft] = useState(value);
  // The value changed from elsewhere (a reset, a reload): shown, unless it's being typed.
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (typeof document === "undefined" || document.activeElement?.id !== id) setDraft(value);
  }
  const inRange = (text: string) => text !== "" && Number(text) >= min && Number(text) <= max;
  const pixels = inRange(draft) ? Number(draft) : Number(value);
  const set = (next: number) => {
    const text = String(clampedPixels(field, next));
    setDraft(text);
    onChange(text);
  };
  const step = PIXEL_STEPS[field];
  // To the next step up or down, also from a number between two steps.
  const less = () => set(Math.ceil(pixels / step) * step - step);
  const more = () => set(Math.floor(pixels / step) * step + step);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <div className="flex items-center gap-1">
        <Button
          variant="outline"
          className="size-9 px-0 text-base pointer-coarse:after:-inset-x-1"
          aria-label={`Less: ${name}`}
          title="Less"
          disabled={readOnly || pixels <= min}
          onClick={less}
        >
          −
        </Button>
        <div className="relative w-[4.75rem]">
          <Input
            id={id}
            role="spinbutton"
            inputMode="numeric"
            autoComplete="off"
            aria-label={name}
            aria-describedby={describedBy}
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={pixels}
            aria-valuetext={`${pixels} pixels`}
            readOnly={readOnly}
            value={draft}
            className="pr-8 text-right tabular-nums"
            onChange={(event) => {
              const next = event.target.value
                .replace(/\D/g, "")
                .replace(/^0+(?=\d)/, "")
                .slice(0, 3);
              setDraft(next);
              if (inRange(next)) onChange(next);
            }}
            onBlur={() => {
              if (draft === "") setDraft(value);
              else if (!inRange(draft)) set(Number(draft));
            }}
            onKeyDown={(event) => {
              if (readOnly || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
              event.preventDefault();
              if (event.key === "ArrowUp") more();
              else less();
            }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-muted-foreground"
          >
            px
          </span>
        </div>
        <Button
          variant="outline"
          className="size-9 px-0 text-base pointer-coarse:after:-inset-x-1"
          aria-label={`More: ${name}`}
          title="More"
          disabled={readOnly || pixels >= max}
          onClick={more}
        >
          +
        </Button>
      </div>
      <span className="text-xs text-muted-foreground">
        {source ? `${source} · ` : ""}
        {min} to {max}
      </span>
    </div>
  );
}

/** The widths an email has by name (docs/adr/0088); any other is one of its own, "Custom". */
const WIDTHS: readonly Choice[] = [
  { name: "Narrow", value: String(EMAIL_WIDTHS.narrow) },
  { name: "Standard", value: String(EMAIL_WIDTHS.standard) },
  { name: "Wide", value: String(EMAIL_WIDTHS.wide) },
];
const CUSTOM = "custom";

/** The card's borders by name, each a number of pixels. */
const BORDERS: readonly Choice[] = [
  { name: "None", value: "0" },
  { name: "Thin", value: "1" },
  { name: "Medium", value: "2" },
  { name: "Thick", value: "4" },
];

/** Whether a Theme field is the email's width or part of the card's frame, set with `FrameControl`. */
export function isFrameField(field: ThemeField): field is ThemePixelField {
  return Object.hasOwn(THEME_PIXEL_FIELDS, field);
}

/**
 * The control of the email's width or of a part of the card's frame (docs/adr/0088,
 * docs/adr/0090): the width and the border by name, the rest as a number of pixels. Whatever is
 * picked or typed, `onChange` only ever gets a value the field takes.
 */
export function FrameControl({
  id,
  field,
  value,
  source,
  readOnly,
  describedBy,
  onChange,
}: {
  /** The id the field's label points at; the label's own is `${id}-label`. */
  id: string;
  field: ThemePixelField;
  /** The value in effect: the one set here, else the default. */
  value: string;
  /** Where it comes from: "set here", "the default". */
  source: string;
  readOnly: boolean;
  describedBy?: string;
  onChange: (value: string) => void;
}) {
  // "Custom" was picked: its number shows, also while it's still one of the named widths.
  const [custom, setCustom] = useState(false);
  if (field === "emailWidth") {
    const own = custom || !WIDTHS.some((width) => width.value === value);
    return (
      <div className="@container flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Choices
            id={own ? `${id}-choices` : id}
            labelledBy={`${id}-label`}
            describedBy={describedBy}
            options={[...WIDTHS, { name: "Custom", value: CUSTOM }]}
            chosen={own ? CUSTOM : value}
            readOnly={readOnly}
            onChoose={(next) => {
              setCustom(next === CUSTOM);
              if (next !== CUSTOM) onChange(next);
            }}
          />
          {!own && <span className="text-xs text-muted-foreground">{source}</span>}
        </div>
        {own && (
          <PixelControl
            id={id}
            field={field}
            name="Custom width"
            value={value}
            source={source}
            readOnly={readOnly}
            describedBy={describedBy}
            onChange={onChange}
          />
        )}
      </div>
    );
  }
  if (field === "cardBorderWidth") {
    // A border set some other way (by a developer) stays among the choices, by its size.
    const options = BORDERS.some((border) => border.value === value)
      ? BORDERS
      : [...BORDERS, { name: `${value} px`, value }];
    return (
      <div className="@container flex flex-wrap items-center gap-x-2 gap-y-1">
        <Choices
          id={id}
          labelledBy={`${id}-label`}
          describedBy={describedBy}
          options={options}
          chosen={value}
          readOnly={readOnly}
          onChoose={onChange}
        />
        <span className="text-xs text-muted-foreground">{source}</span>
      </div>
    );
  }
  return (
    <PixelControl
      id={id}
      field={field}
      name={LABELS[field]}
      value={value}
      source={source}
      readOnly={readOnly}
      describedBy={describedBy}
      onChange={onChange}
    />
  );
}

/** What the form calls a field. */
export function themeLabel(field: ThemeField): string {
  return DISPLAY_LABELS[field] ?? LABELS[field];
}

/** One folding section of the form: its title, a word on where its values come from, its fields. */
export function ThemeSection({
  id,
  title,
  open,
  onToggle,
  status,
  children,
}: {
  /** For a link to it, such as `#sender`. */
  id?: string;
  title: string;
  open: boolean;
  onToggle: (open: boolean) => void;
  status?: string;
  children: ReactNode;
}) {
  return (
    <details
      id={id}
      open={open || undefined}
      onToggle={(event) => onToggle(event.currentTarget.open)}
      className="group/section scroll-mt-[calc(var(--sticky-top,0px)+1rem)] rounded-lg border bg-background shadow-xs open:pb-4"
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-4 py-3 outline-none select-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/70 [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon className="text-muted-foreground transition-transform group-open/section:rotate-90" />
        <h2 className="text-sm font-semibold">{title}</h2>
        <span className="ml-auto text-xs text-muted-foreground">{status}</span>
      </summary>
      <div className="flex flex-col gap-5 border-t px-4 pt-4">{children}</div>
    </details>
  );
}

/**
 * The Brand on a small email, as inboxes show it: who it's from in the inbox's list, then the logo,
 * a heading, a line of text with a link, and a button on the card, in the Brand's colours and font. The email
 * in a preview may not use all of them, so every change shows here.
 */
export function ThemeSample({
  value,
  sendsFromLivery = false,
}: {
  value: (field: ThemeField) => string | undefined;
  /**
   * Built-in sending sends each workspace's emails from Livery's address for it, under the
   * workspace's name when the Brand has no sender name (sender.ts).
   */
  sendsFromLivery?: boolean;
}) {
  const primary = value("primaryColor") ?? "#1f2937";
  const logo = value("logoUrl");
  const sender = value("senderName") ?? (sendsFromLivery ? "Your workspace's name" : undefined);
  const address = sendsFromLivery
    ? "Livery's address for each workspace"
    : (value("senderAddress") ?? "No sender address yet: add one under Sender");
  const font = value("fontFamily");
  // The email's width and the card's frame (docs/adr/0088, docs/adr/0090), in real pixels but
  // for the width, which is the card's share of the widest email there can be.
  const frame = (field: ThemePixelField) => Number(value(field) ?? FRAME_DEFAULTS[field]);
  const border = frame("cardBorderWidth");
  const margin = frame("cardMargin");
  return (
    <section
      aria-label="Your Brand on an email"
      className="overflow-hidden rounded-lg border bg-background shadow-xs"
    >
      <div className="flex items-center gap-3 border-b px-4 py-3">
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
          style={{ backgroundColor: primary }}
        >
          {(sender ?? "?").trim().charAt(0).toUpperCase() || "?"}
        </span>
        <div className="min-w-0 flex-1 text-sm leading-tight">
          <p className="truncate font-semibold">
            {sender ?? (
              <span className="font-normal text-muted-foreground">No sender name yet</span>
            )}
          </p>
          <p className="truncate text-xs text-muted-foreground">{address}</p>
        </div>
        <span className="shrink-0 text-xs text-muted-foreground">Inbox</span>
      </div>
      <div
        data-testid="brand-sample-page"
        className="px-4"
        style={{
          backgroundColor: value("backgroundColor") ?? "#f3f4f6",
          paddingTop: margin,
          paddingBottom: margin,
        }}
      >
        <div
          data-testid="brand-sample-card"
          className="mx-auto flex flex-col gap-3 px-5 text-sm leading-6"
          style={{
            width: `${(frame("emailWidth") / THEME_PIXEL_FIELDS.emailWidth.max) * 100}%`,
            backgroundColor: value("cardColor") ?? "#ffffff",
            color: value("textColor"),
            fontFamily: font,
            borderRadius: frame("cardRadius"),
            border:
              border > 0
                ? `${border}px solid ${value("cardBorderColor") ?? FRAME_DEFAULTS.cardBorderColor}`
                : undefined,
            paddingTop: frame("cardPadding"),
            paddingBottom: frame("cardPadding"),
          }}
        >
          {logo ? (
            <img
              src={logo}
              alt={value("senderName") ?? "Your logo"}
              referrerPolicy="no-referrer"
              className="mx-auto h-auto max-h-12 w-auto max-w-[9rem] object-contain"
            />
          ) : (
            // On the white sample email in either mode: fixed greys, not the dashboard's.
            <span className="mx-auto rounded-sm border border-dashed border-black/20 px-3 py-1.5 text-[0.6875rem] text-[#62605b]">
              Your logo
            </span>
          )}
          <p className="text-center text-lg leading-snug font-semibold">Welcome aboard!</p>
          <p>
            Hi Ada, we're glad you're here. Any questions?{" "}
            <span
              data-testid="sample-link"
              className={value("linkUnderline") === "off" ? undefined : "underline"}
              style={{ color: value("linkColor") ?? primary }}
            >
              Just let us know
            </span>
            .
          </p>
          <span
            className="mx-auto inline-block rounded-sm px-5 py-2 text-sm font-medium text-white"
            style={{ backgroundColor: primary }}
          >
            Get started
          </span>
        </div>
      </div>
    </section>
  );
}

/** How far Darker and Lighter move a colour's lightness: about 4 points a step. */
const NUDGE = 0.04;
/** Darker stops at this lightness and Lighter at the other: never near black or near white. */
const DARKEST = 0.15;
const LIGHTEST = 0.9;

/**
 * `hex` (#rrggbb) a step darker (negative `by`) or lighter: its HSL lightness moved by `by` (0.04 is
 * 4 points), hue and saturation kept, so each step is small. A step never goes past L=15 or L=90
 * (a colour already past one stays as it is).
 */
export function nudged(hex: string, by: number): string {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  const next =
    by < 0 ? Math.max(l + by, Math.min(l, DARKEST)) : Math.min(l + by, Math.max(l, LIGHTEST));
  const c = (1 - Math.abs(2 * next - 1)) * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = next - c / 2;
  const sector = Math.floor(((h % 6) + 6) % 6);
  const [r1, g1, b1] = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ][sector] as [number, number, number];
  return `#${[r1, g1, b1]
    .map((channel) =>
      Math.round((channel + m) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** A colour as `<input type="color">` takes it (#rrggbb), or undefined if it can't be one. */
export function hexColour(value: string): string | undefined {
  const text = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(text)) return text.toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(text);
  if (short)
    return `#${short[1]!}${short[1]!}${short[2]!}${short[2]!}${short[3]!}${short[3]!}`.toLowerCase();
  return undefined;
}

/**
 * A colour field: a swatch that opens the picker, the colour in words with where it comes from
 * (its code, `code`, once the picker was opened or the value has a problem), and Darker and
 * Lighter, which show what they did for a moment.
 */
export function ColourControl({
  id,
  field,
  colour,
  source,
  readOnly,
  problem,
  describedBy,
  onStart,
  onChange,
  code,
}: {
  /** The id the field's label points at: the words' button, or the code's input. */
  id: string;
  field: ThemeField;
  /** What the email shows: the value being typed, else the one in effect. */
  colour: string;
  /** Where it comes from, after its name: "set here", "the default". */
  source: string;
  readOnly: boolean;
  problem: string | undefined;
  describedBy: string;
  /** The person started changing it: opened the picker, or stepped it. */
  onStart: () => void;
  onChange: (value: string) => void;
  /** The colour's code input; `autoFocus` when it was just opened from the words. */
  code: (autoFocus: boolean) => ReactNode;
}) {
  // A colour's code (#0d645d) shows once its picker is opened.
  const [codeShown, setCodeShown] = useState(false);
  // The last Darker or Lighter step, shown as before → after for a moment.
  const [stepped, setStepped] = useState<{ before: string; after: string; at: number }>();
  useEffect(() => {
    if (stepped === undefined) return undefined;
    const timer = setTimeout(() => setStepped(undefined), 2500);
    return () => clearTimeout(timer);
  }, [stepped]);
  const hex = hexColour(colour);
  return (
    <>
      {/* In a narrow column (the designer's Properties) Darker and Lighter go under the colour. */}
      <div className="flex flex-wrap items-center gap-2">
        <label
          className={cn(
            "relative size-9 shrink-0 cursor-pointer overflow-hidden rounded-md border border-foreground/15 pointer-coarse:size-11 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.4)] focus-within:ring-3 focus-within:ring-ring/70",
            readOnly && "cursor-not-allowed",
            // No colour of its own yet: an empty, dashed swatch.
            colour === "" && "border-dashed border-foreground/30",
          )}
          style={{ background: CSS.supports("color", colour) ? colour : "transparent" }}
          title={readOnly ? undefined : "Pick a colour"}
        >
          <input
            type="color"
            aria-label="Open the colour picker"
            aria-describedby={`${id}-label`}
            disabled={readOnly}
            value={hex ?? "#000000"}
            onFocus={onStart}
            onClick={() => {
              onStart();
              setCodeShown(true);
            }}
            onChange={(event) => onChange(event.target.value)}
            className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          />
        </label>
        {codeShown || problem ? (
          code(codeShown && !problem)
        ) : (
          // The colour in words and where it comes from; its code shows once the picker opens.
          <button
            type="button"
            id={id}
            aria-describedby={describedBy}
            disabled={readOnly}
            title={readOnly ? colour : "Show the colour code"}
            onClick={() => {
              onStart();
              setCodeShown(true);
            }}
            className="flex h-9 min-w-36 flex-1 cursor-pointer items-center gap-1.5 rounded-md border border-field bg-background px-3 text-left text-sm shadow-xs outline-none pointer-coarse:h-11 hover:border-foreground/60 hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/70 disabled:cursor-default disabled:hover:bg-background"
          >
            <span className="shrink-0">
              {capitalised(colourName(colour) ?? (colour || "Not set"))}
            </span>
            <span className="truncate text-xs text-muted-foreground">{source}</span>
          </button>
        )}
        {!readOnly && hex && (
          <div role="group" aria-label={`Adjust ${LABELS[field]}`} className="flex shrink-0 gap-1">
            {(
              [
                ["Darker", -NUDGE],
                ["Lighter", NUDGE],
              ] as const
            ).map(([step, by]) => (
              <Button
                key={step}
                size="xs"
                variant="outline"
                title={`A step ${step.toLowerCase()}`}
                // As dark or as light as a step goes.
                disabled={nudged(hex, by) === hex}
                onClick={() => {
                  onStart();
                  const after = nudged(hex, by);
                  onChange(after);
                  setStepped({ before: hex, after, at: Date.now() });
                }}
              >
                {step}
              </Button>
            ))}
          </div>
        )}
      </div>
      {stepped && (
        // What a Darker or Lighter step did, for a moment.
        <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span
            aria-hidden
            className="inline-block size-4 rounded-sm border border-foreground/15"
            style={{ backgroundColor: stepped.before }}
          />
          <span aria-hidden>→</span>
          <span
            aria-hidden
            className="inline-block size-4 rounded-sm border border-foreground/15"
            style={{ backgroundColor: stepped.after }}
          />
          <span className="font-mono">
            {stepped.before} → {stepped.after}
          </span>
        </p>
      )}
    </>
  );
}

/** "Saved" beside a field for a moment after its save lands: call `flash()` when it does. */
export function useSavedFlash(): { saved: boolean; flash: () => void } {
  const [saved, setSaved] = useState<number>();
  useEffect(() => {
    if (saved === undefined) return undefined;
    const timer = setTimeout(() => setSaved(undefined), 2000);
    return () => clearTimeout(timer);
  }, [saved]);
  return { saved: saved !== undefined, flash: () => setSaved(Date.now()) };
}
