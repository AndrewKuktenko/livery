/**
 * The canvas as a phone shows the email (docs/adr/0104): the rule compile writes as phone CSS
 * (packages/compile/src/phone.ts), applied to what the canvas draws inline. Sizes come from the
 * contract's rule, so the Mobile view and a phone agree.
 */
import {
  PHONE_WIDTH,
  phoneIconPadding,
  phoneLineHeight,
  phoneSidePadding,
  phoneTextSize,
} from "@livery/contract";
import type { CSSProperties } from "react";

/** A design's padding (one to four sizes, `"0 50px"`) with its sides as a phone has them. */
export function phonePadding(padding: string | number | undefined): string | number | undefined {
  if (typeof padding !== "string") return padding;
  const [top = 0, right = top, bottom = top, left = right] = padding
    .trim()
    .split(/\s+/)
    .map((side) => Number.parseFloat(side) || 0);
  return `${top}px ${phoneSidePadding(right)}px ${bottom}px ${phoneSidePadding(left)}px`;
}

/** A Box's or a row's look with its side padding and margin as a phone has them. */
export function phoneFrame<T extends { padding?: string; margin?: number }>(
  look: T | undefined,
): T | undefined {
  if (!look) return look;
  return {
    ...look,
    ...(look.padding !== undefined && { padding: phonePadding(look.padding) as string }),
    ...(look.margin !== undefined && { margin: phoneSidePadding(look.margin) }),
  };
}

/** Headings are these multiples of their Text's size, as mail apps make them. */
const HEADINGS = [
  ["--h1-size", 2],
  ["--h2-size", 1.5],
  ["--h3-size", 1.17],
] as const;

/**
 * A Text's size, line height and headings on a phone: `size` and `lineHeight` its own (or the
 * Layout's 16 and 24), `own` the size it chose for phones.
 */
export function phoneText(
  size: number,
  lineHeight: number,
  own: number | undefined,
): CSSProperties {
  const phone = own ?? phoneTextSize(size);
  const look: Record<string, string> = {
    fontSize: `${phone}px`,
    lineHeight: `${phoneLineHeight(lineHeight, size, phone)}px`,
  };
  for (const [variable, times] of HEADINGS) {
    const heading = Math.round(size * times);
    look[variable] = `${own === undefined ? phoneTextSize(heading) : Math.round(own * times)}px`;
  }
  // Its words of a size of their own follow its own phone size, in proportion (PHONE_WORDS_CSS).
  if (own !== undefined) look["--phone-ratio"] = String(own / size);
  return look;
}

/** The space a social row's icons have on a phone: its width less the row's own side padding. */
export function phoneRowRoom(padding: string | undefined): number {
  // Unset, MJML's 25px at each side, as compile leaves it.
  if (padding === undefined) return PHONE_WIDTH - 50;
  const [, right = 0, , left = right] = padding
    .trim()
    .split(/\s+/)
    .map((side) => Number.parseFloat(side) || 0);
  return PHONE_WIDTH - phoneSidePadding(left) - phoneSidePadding(right);
}

/** A social row's space around each icon on a phone. */
export { phoneIconPadding, phoneTextSize };

/**
 * Words with a size of their own (`<span style="font-size: 48px">`), on the phone canvas, with
 * the line height compile gives them (1.25 times the size): by the rule, or in proportion to
 * their Text's own phone size (`--phone-ratio`) when it chose one. Spans only: a Text's own box
 * has its phone size inline already.
 */
export const PHONE_WORDS_CSS = Array.from({ length: 72 - 7 }, (_, index) => index + 8)
  .map((size) => {
    const ratio = `var(--phone-ratio, ${phoneTextSize(size) / size})`;
    return `.phone-sizes span[style*="font-size: ${size}px"]{font-size:calc(${size}px * ${ratio})!important;line-height:calc(${size * 1.25}px * ${ratio})!important}`;
  })
  .join("");
