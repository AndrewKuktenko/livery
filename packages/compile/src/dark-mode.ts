/**
 * The `transparent_image` check (spec #50, docs/adr/0050): an image or logo Element showing an
 * image with see-through parts, with no solid background behind it: none of its own, its
 * columns', its row's, its Box's or the card's. When a phone's dark mode turns the page dark, a
 * logo's dark lettering on nothing but the page disappears with it.
 */
import { childLists, type BodyDesign, type Element } from "@livery/contract";

/** An image a design shows with nothing behind it, and where. */
export interface UnbackedImage {
  /** The image or logo Element's ID. */
  element: string;
  type: "image" | "logo";
  /** The image's URL as recipients get it (no Liquid). */
  url: string;
}

/**
 * The images `design` shows with no solid background behind them: image Elements, and logo
 * Elements (their own image, else the Brand's `logoUrl`, from `theme`), with no solid
 * `backgroundColor` on themselves, their columns, their columns' row or any Box around them,
 * nor a Box's background image, and outside the card or on a card that isn't solid (`card`, the
 * colour the Layout puts behind the body; undefined for a Layout with none). Images whose URL
 * has Liquid are left out: the payload decides them, and the check reads only what's known at
 * publish.
 */
export function unbackedImages(
  design: BodyDesign,
  theme: Readonly<Record<string, string>>,
  card?: string,
): UnbackedImage[] {
  const found: UnbackedImage[] = [];
  const onCard = isSolid(card, theme);
  const visit = (elements: readonly Element[], backed: boolean) => {
    for (const element of elements) {
      const style: { backgroundColor?: string; backgroundImage?: string } | undefined =
        "style" in element ? element.style : undefined;
      // A columns Element's row background is behind all its columns (ADR 0091).
      const row = element.type === "columns" ? element.style?.row : undefined;
      // A Box outside the card is on the page (ADR 0090).
      const outside = element.type === "section" && element.outside === true;
      const behind =
        (backed && !outside) || hasBackground(style, theme) || hasBackground(row, theme);
      if ((element.type === "image" || element.type === "logo") && !behind) {
        const url = (
          element.type === "image" ? element.src : (element.src ?? theme.logoUrl ?? "")
        ).trim();
        if (url !== "" && !/\{[{%]/.test(url)) {
          found.push({ element: element.id, type: element.type, url });
        }
      }
      for (const list of childLists(element)) visit(list, behind);
    }
  };
  visit(design.elements, onCard);
  return found;
}

function hasBackground(
  style: { backgroundColor?: string; backgroundImage?: string } | undefined,
  theme: Readonly<Record<string, string>>,
): boolean {
  return isSolid(style?.backgroundColor, theme) || Boolean(style?.backgroundImage?.trim());
}

/**
 * Whether a colour hides what's behind it: not `transparent`, nor with an alpha under 1
 * (`#rrggbbaa`, `rgba()`). A Brand colour (`theme.cardColor`) is the Brand's.
 */
function isSolid(given: string | undefined, theme: Readonly<Record<string, string>>): boolean {
  const colour = given?.startsWith("theme.")
    ? theme[given.slice("theme.".length)]?.trim().toLowerCase()
    : given?.trim().toLowerCase();
  if (colour === undefined || colour === "" || colour === "transparent") return false;
  const eight = /^#[0-9a-f]{6}([0-9a-f]{2})$/.exec(colour);
  if (eight) return eight[1] === "ff";
  const four = /^#[0-9a-f]{3}([0-9a-f])$/.exec(colour);
  if (four) return four[1] === "f";
  const rgba = /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)$/.exec(colour);
  if (rgba) return Number(rgba[1]) >= 1;
  return true;
}

/** What the check says of one such image, after the Template's name. */
export function transparentImageMessage({ element, type }: UnbackedImage): string {
  const what =
    type === "logo" ? `the logo (Element "${element}")` : `an image (Element "${element}")`;
  return `${what} has see-through parts and no background colour behind it: in dark mode, its dark parts can disappear into the dark background. Give the block a background colour, or use a version of the image with a solid background`;
}
