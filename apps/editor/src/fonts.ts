/**
 * Fonts every inbox has, by name, each with what to show where it's missing: the one list the
 * designer's font picker, Brand's and the inline ask choose from, so nobody types a CSS list.
 */
export const INBOX_FONTS: readonly (readonly [name: string, stack: string])[] = [
  ["Arial", "Arial, Helvetica, sans-serif"],
  ["Helvetica", "Helvetica, Arial, sans-serif"],
  ["Verdana", "Verdana, Geneva, sans-serif"],
  ["Tahoma", "Tahoma, Verdana, sans-serif"],
  ["Trebuchet MS", "'Trebuchet MS', Helvetica, sans-serif"],
  ["Georgia", "Georgia, 'Times New Roman', serif"],
  ["Times New Roman", "'Times New Roman', Times, serif"],
  ["Courier New", "'Courier New', Courier, monospace"],
];

/**
 * A font list as people name it: its first font (`"SF Pro Display", Arial` → SF Pro Display),
 * or the inbox font it is.
 */
export function fontName(stack: string): string {
  const known = INBOX_FONTS.find(([, listed]) => listed === stack.trim());
  if (known) return known[0];
  return (stack.split(",")[0] ?? stack).trim().replace(/^["']|["']$/g, "") || stack;
}

/** Whether a font list is one of the inbox fonts, as the pickers write them. */
export function isInboxFont(stack: string | undefined): boolean {
  return stack === undefined || INBOX_FONTS.some(([, listed]) => listed === stack);
}

/** Livery's own font, a Theme's until it picks one (compile's `DEFAULT_THEME.fontFamily`). */
export const DEFAULT_FONT = "Helvetica, Arial, sans-serif";
