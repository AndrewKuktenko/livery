/**
 * How an email fits a phone (issue #90, docs/adr/0104). An email is one design, and on screens
 * narrower than `PHONE_BREAKPOINT` Livery shrinks what would crowd a phone: text over 24px to two
 * thirds (never under 24px, so reading size never drops), side padding over 24px to 24px, and a
 * social row's spacing so its icons stay on one row. Compile writes it as phone CSS, and the
 * designer's Mobile view draws the same with these functions.
 */

/** A phone is a screen narrower than this, where columns stack too. */
export const PHONE_BREAKPOINT = 480;

/** The width a phone's email is laid out at: the preview's and the Mobile view's. */
export const PHONE_WIDTH = 375;

/** The size and side padding above which a phone shrinks them. */
const PHONE_LIMIT = 24;

/** Text `px` on a phone: over 24px, two thirds of it, but never under 24px. */
export function phoneTextSize(px: number): number {
  return px <= PHONE_LIMIT ? px : Math.max(PHONE_LIMIT, Math.round((px * 2) / 3));
}

/** Left or right padding `px` on a phone: at most 24px. */
export function phoneSidePadding(px: number): number {
  return Math.min(px, PHONE_LIMIT);
}

/**
 * A social row's `iconPadding` on a phone: as it is when the row fits `room` (a phone's width
 * less the row's own side padding there), else the most that keeps `icons` icons of `size` on
 * one row (at least 2px).
 */
export function phoneIconPadding(
  icons: number,
  size: number,
  padding: number,
  room: number = PHONE_WIDTH,
): number {
  if (icons * (size + 2 * padding) <= room) return padding;
  return Math.max(2, Math.floor((room - icons * size) / (2 * icons)));
}

/** A line height for text that is `phoneSize` on a phone and `size` elsewhere: in proportion. */
export function phoneLineHeight(lineHeight: number, size: number, phoneSize: number): number {
  return Math.round((lineHeight * phoneSize) / size);
}
