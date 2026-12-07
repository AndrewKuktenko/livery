import { isThemePixelField, THEME_PIXEL_FIELDS, type ThemeField } from "@livery/contract";
import type { ThemeValueIssue } from "../theme-values.ts";

/**
 * What the Theme's fields and their problems are called, in en-US: the dashboard's words.
 */
export const THEME_LABELS: Record<ThemeField, string> = {
  logoUrl: "Logo address",
  headerImageUrl: "Header image address",
  primaryColor: "Primary colour",
  backgroundColor: "Background colour",
  cardColor: "Card colour",
  emailWidth: "Email width",
  cardRadius: "Card corners",
  cardBorderWidth: "Card border",
  cardBorderColor: "Card border colour",
  cardPadding: "Space inside the card, top and bottom",
  cardMargin: "Space around the card",
  textColor: "Text colour",
  linkColor: "Link colour",
  linkUnderline: "Underline links",
  fontFamily: "Font",
  footer: "Footer text",
  senderName: "Sender name",
  senderAddress: "Sender address",
  replyTo: "Replies go to",
  timeZone: "Time zone",
};

/**
 * What the Brand's form calls the fields it names differently from `THEME_LABELS`: a review of
 * its changes says the same names ("Brand: Your logo").
 */
export const THEME_FORM_LABELS: Partial<Record<ThemeField, string>> = {
  logoUrl: "Your logo",
  headerImageUrl: "Header image",
};

/**
 * A Brand field's change as an email's Publish says it goes along (docs/adr/0074): "your logo",
 * "your colours". Fields that read as one thing to a manager share their words.
 */
export const THEME_WORDS: Record<ThemeField, string> = {
  logoUrl: "your logo",
  headerImageUrl: "your header image",
  primaryColor: "your colours",
  backgroundColor: "your colours",
  cardColor: "your colours",
  emailWidth: "your email width",
  cardRadius: "your card's look",
  cardBorderWidth: "your card's look",
  cardBorderColor: "your card's look",
  cardPadding: "your card's look",
  cardMargin: "your card's look",
  textColor: "your colours",
  linkColor: "your links",
  linkUnderline: "your links",
  fontFamily: "your font",
  footer: "your footer",
  senderName: "your sender",
  senderAddress: "your sender",
  replyTo: "your reply-to address",
  timeZone: "your time zone",
};

/** Theme fields that hold an image URL, and what the image is ("Upload logo"). */
export const IMAGE_NAMES: Partial<Record<ThemeField, string>> = {
  logoUrl: "logo",
  headerImageUrl: "header image",
};

/**
 * What's wrong with a value that can't be saved (`themeValueIssue`), given the value typed and
 * the field it's in.
 */
export const THEME_VALUE_ISSUES: Record<
  ThemeValueIssue,
  (text: string, field: ThemeField) => string
> = {
  colour: (text) => `"${text}" isn't a colour emails can use. Use a colour code such as #2b4fb8.`,
  email: (text) => `"${text}" isn't an email address.`,
  url: () => "Use a full address that starts with https.",
  oneLine: () => "Keep it on one line.",
  onOff: () => "Type on or off.",
  pixels: (_text, field) => {
    if (!isThemePixelField(field)) return "Use a whole number.";
    const { min, max } = THEME_PIXEL_FIELDS[field];
    return `Use a whole number from ${min} to ${max}.`;
  },
};
