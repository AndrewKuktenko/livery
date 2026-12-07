/**
 * One way to write a date or time everywhere in the editor: "6 Nov 2026" for a day, "6 Nov 2026,
 * 16:04" for a moment, and "4 min ago" where recency matters (the audit log, alerts), with the
 * full moment as its title.
 */
const DAY: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
const MOMENT: Intl.DateTimeFormatOptions = { ...DAY, hour: "numeric", minute: "2-digit" };

export function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, DAY);
}

export function formatMoment(iso: string): string {
  return new Date(iso).toLocaleString(undefined, MOMENT);
}

const RELATIVE = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "short" });
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

/** "just now", "4 min ago", "3 hr ago", "yesterday"; past a week, the day itself. */
export function formatAgo(iso: string, now = Date.now()): string {
  const elapsed = now - new Date(iso).getTime();
  if (elapsed < 45_000) return "just now";
  if (elapsed > 7 * 86_400_000) return formatDay(iso);
  for (const [unit, size] of UNITS) {
    if (elapsed >= size) return RELATIVE.format(-Math.floor(elapsed / size), unit);
  }
  return RELATIVE.format(-1, "minute");
}

/** A rough "about an hour" for a wait given in seconds, as the API's limits state them. */
export function formatWait(seconds: number): string {
  if (seconds < 90) return `${String(Math.max(1, Math.round(seconds)))} seconds`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 55) return `${String(minutes)} minutes`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? "about an hour" : `about ${String(hours)} hours`;
}
