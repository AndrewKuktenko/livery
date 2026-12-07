# Dates render in the Theme's time zone, UTC by default, never the host's

LiquidJS's `date` filter shows times in the process's own time zone unless told otherwise, and it reads month names from the process's locale. Slot Liquid runs in three places: the API's publish checks and preview, and the SDK in each customer's process. So the same booking could show `Jan 01, 2026` in a preview on a UTC server and `Dec 31, 2025` in the email a New York server sent. Rendering must not depend on the host.

So every render picks one time zone, in this order:

1. The render's own `timeZone` option (`RenderOptions.timeZone` in `@livery/render`, which the SDK's render option and the preview's `timeZone` field set).
2. The Theme's `timeZone` field, an IANA name. Like every Theme field it inherits level by level (a Tenant in Tokyo can set `Asia/Tokyo` while the Workspace keeps `UTC`) and can be Locked. Writes are refused with 400 `invalid_request` unless the runtime's `Intl` knows the name. It is resolved at publish into each bundle entry's `theme`, so the SDK reads it from the entry that renders, with no new bundle field.
3. UTC, Livery's default for the field and for bundles published before it existed.

The render passes it to the filters as the `timeZone` global, beside `locale` (`filters.ts`). Livery wraps LiquidJS's `date` filter so its time-zone argument defaults to that global, and `format_date` uses it too, so both filters agree. A time zone the Slot names (`date: "%H:%M", "Europe/Paris"`) still wins. The engines also set `timezoneOffset: 0` and `locale: "en-US"`, so the `date_to_*` filters and strftime's month and day names don't read the host either.

A value with no time, such as `2026-01-01` from `z.iso.date()`, is a calendar date. JavaScript reads it as midnight UTC, which any time zone west of UTC would show as the day before, so the filters always show it in UTC, as written.

Preview, test sends and the publish checks all render through `renderEmail` with the level's entry, so they show the same dates the SDK sends, given the same `timeZone` option.

## Considered options

- UTC only, with no field: fixes host dependence, but every Slot that prints a local time would have to name the zone, once per Tenant, in Liquid that Tenants copy around.
- A time zone on the Tenant row: Tenants are optional, so a single-brand Workspace couldn't set one, and it wouldn't inherit through Groups the way the rest of the brand does.
- Treating date-only values like any other time: correct in the narrow sense, but it moves every check-in date back a day for Workspaces west of UTC.

## Consequences

- `{{ timeZone }}` and `{{ locale }}` are readable in Slots. Data keys of the same name shadow them as variables but not in the filters.
- A bundle published before this ADR has no `timeZone` in its entries and renders in UTC. That changes dates only for customers whose hosts weren't on UTC, which is the bug.
- An invalid name that reaches a render some other way (a render option the SDK didn't check) throws from the filter, so the publish check or the SDK's fallback reports it.
