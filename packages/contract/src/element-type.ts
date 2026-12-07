/**
 * The kinds of Element a Body design is made of (body-design.ts), on their own so that a module
 * body-design.ts depends on (the Version diff, through the hierarchy) can name them too.
 */
export const ELEMENT_TYPES = [
  "logo",
  "text",
  "button",
  "image",
  "divider",
  "spacer",
  "social",
  "html",
  "section",
  "columns",
  "conditional",
  "repeat",
  "synced",
] as const;
export type ElementType = (typeof ELEMENT_TYPES)[number];
