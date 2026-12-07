/**
 * Counting the presses of a double or triple click on the canvas, kept apart from the rich text
 * (loaded only once a text is opened) so the click that opens one counts too.
 */

/** The last press of the main button: where, when, and how many in a row it made. */
let lastPress: { x: number; y: number; at: number; count: number } | undefined;

/**
 * How many presses in a row `event` is, for a double or triple click: the browser's count, or,
 * for presses that come without one (a tool's clicks, each with a count of 1), presses at the
 * same spot less than half a second apart. Called once for each press.
 */
export function pressCount(event: MouseEvent): number {
  const now = event.timeStamp;
  const previous = lastPress;
  let count = 1;
  if (
    previous &&
    now - previous.at < 500 &&
    Math.abs(event.clientX - previous.x) < 6 &&
    Math.abs(event.clientY - previous.y) < 6
  ) {
    count = previous.count + 1;
  }
  count = Math.max(event.detail, count);
  lastPress = { x: event.clientX, y: event.clientY, at: now, count };
  return count;
}
