import type { FilterImplOptions, Liquid } from "liquidjs";

/**
 * Livery's own filters, formatted for the locale the email is written in (the `locale` global
 * every render passes; en-US when there is none):
 *
 *   {{ paidAt | format_date: "long" }}                      May 12, 2026
 *   {{ paidAt | format_date: "short", "America/New_York" }} 5/12/26
 *   {{ paidAt | format_date: "full" }}                      Tuesday, May 12, 2026
 *   {{ paidAt | format_date: "weekday" }}                   Tuesday (en-US), mardi (fr)
 *   {{ paidAt | format_date: "time" }}                      9:30 AM (en-US), 09:30 (fr)
 *   {{ total | format_currency: "EUR" }}                    €1,234.50 (en-US), 1 234,50 € (fr)
 *
 * `format_date` takes an ISO 8601 string, a Date or epoch milliseconds, a style and an IANA time
 * zone (the render's time zone by default: see `TIME_ZONE_GLOBAL`). The style is one of
 * `DATE_FORMATS`: `short`, `medium` (the default), `long` or `full` for the date, `weekday` for the
 * day's name alone, `time` for the time of day alone (hours and minutes). Slots put the pieces
 * together in their own words, which differ by locale anyway: `{{ startsAt | format_date: "full"
 * }} from {{ startsAt | format_date: "time" }} to {{ endsAt | format_date: "time" }}`.
 * `format_currency` takes a number in major units and an ISO 4217 code. Input that isn't a date
 * or number is returned unchanged; an unknown style, time zone or currency throws, so the publish
 * check reports it.
 *
 * LiquidJS's own `date` filter is wrapped the same way, so neither depends on the host's time
 * zone (docs/adr/0031-dates-render-in-the-themes-time-zone.md).
 */
export const LIVERY_FILTERS = ["format_date", "format_currency"] as const;

/**
 * What each `format_date` style asks `Intl.DateTimeFormat` for. The editor's chips show a date
 * field's example in the date styles too (`DATE_STYLES` in apps/editor/src/field-output.ts).
 */
const DATE_FORMATS: ReadonlyMap<string, Intl.DateTimeFormatOptions> = new Map([
  ["short", { dateStyle: "short" }],
  ["medium", { dateStyle: "medium" }],
  ["long", { dateStyle: "long" }],
  ["full", { dateStyle: "full" }],
  ["weekday", { weekday: "long" }],
  ["time", { timeStyle: "short" }],
] as const);

/** The global each render passes so filters know the email's locale. */
export const LOCALE_GLOBAL = "locale";

/**
 * The global each render passes so the date filters know the time zone to show times in: the
 * render's own `timeZone`, else the Theme's, else UTC. Never the host's.
 */
export const TIME_ZONE_GLOBAL = "timeZone";

/** What every render passes besides the data. Slots can read them, so they aren't payload. */
export const RENDER_GLOBALS: ReadonlySet<string> = new Set([LOCALE_GLOBAL, TIME_ZONE_GLOBAL]);

/**
 * The global for the resolved Theme (`theme.<field>`). Unlike `RENDER_GLOBALS`, publish checks
 * read it against its known fields (`BUILT_IN_VARIABLES` in the contract), since a payload's own
 * `theme` wins over it.
 */
export const THEME_GLOBAL = "theme";

/**
 * The global for the Workspace's details (`workspace.phone`, docs/adr/0056). A payload's own
 * top-level `workspace` wins over it, as with `theme`.
 */
export const WORKSPACE_GLOBAL = "workspace";

/** Times without a time zone default to this. */
export const DEFAULT_TIME_ZONE = "UTC";

/**
 * A date with no time (`2026-01-01`, as `z.iso.date()` gives) is a calendar date: it shows as
 * written in every time zone, instead of as midnight UTC moved back a day west of Greenwich.
 */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

interface FilterThis {
  context: { globals: Record<string, unknown> };
}

function localeOf(filter: FilterThis): string {
  const locale = filter.context.globals[LOCALE_GLOBAL];
  return typeof locale === "string" ? locale : "en-US";
}

/** The time zone to show `value` in: UTC for a calendar date, else `named`, else the render's. */
function timeZoneFor(filter: FilterThis, value: unknown, named: unknown): unknown {
  if (typeof value === "string" && DATE_ONLY.test(value)) return DEFAULT_TIME_ZONE;
  if (named !== undefined) return named;
  const timeZone = filter.context.globals[TIME_ZONE_GLOBAL];
  return typeof timeZone === "string" && timeZone !== "" ? timeZone : DEFAULT_TIME_ZONE;
}

function formatDate(this: FilterThis, value: unknown, style = "medium", named?: unknown) {
  const timeZone = timeZoneFor(this, value, named);
  if (typeof timeZone !== "string") {
    throw new Error(`format_date: the time zone ${JSON.stringify(timeZone)} isn't an IANA name`);
  }
  const format = DATE_FORMATS.get(style);
  if (!format) {
    throw new Error(
      `format_date: the style ${JSON.stringify(style)} isn't short, medium, long, full, weekday or time`,
    );
  }
  const date =
    value instanceof Date
      ? value
      : typeof value === "string" || typeof value === "number"
        ? new Date(value)
        : undefined;
  if (!date || Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(localeOf(this), { ...format, timeZone }).format(date);
}

function formatCurrency(this: FilterThis, value: unknown, currency: unknown) {
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) {
    throw new Error(
      `format_currency: the currency ${JSON.stringify(currency)} isn't an ISO 4217 code such as "EUR"`,
    );
  }
  const amount = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof amount !== "number" || !Number.isFinite(amount)) return value;
  return new Intl.NumberFormat(localeOf(this), { style: "currency", currency }).format(amount);
}

export function registerLiveryFilters(engine: Liquid): void {
  engine.registerFilter("format_date", formatDate);
  engine.registerFilter("format_currency", formatCurrency);
  const builtInDate = engine.filters["date"];
  if (typeof builtInDate !== "function") return;
  // `date: format, timeZone` with the time zone defaulted as above.
  const date: FilterImplOptions = function (this: FilterThis, value, format, named) {
    return builtInDate.call(this as never, value, format, timeZoneFor(this, value, named));
  };
  engine.registerFilter("date", date);
}
