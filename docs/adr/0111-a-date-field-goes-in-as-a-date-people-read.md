# A date field goes in as a date people read, and a field with filters is still a chip

A building's "Package picked up" said "picked up from the front desk on 2026-11-14T21:58:03.123Z". Its text read `{{ pickedUpAt }}`, a date field (`format: "date"`), and the app sent `new Date().toISOString()`. Livery already formats dates: `format_date` (`packages/render/src/filters.ts`) shows an ISO string, a Date or epoch milliseconds as "November 14, 2026" in the Brand's time zone (ADR 0031), and shows a calendar date (`2026-11-14`) as written. But the editor's Insert a field wrote every field as `{{ key }}`, so no manager ever got it, and a text that did use a filter (`{{ workspace.name | upcase }}`) showed on the canvas as its Liquid instead of a chip, since a chip was made only for `{{ path }}`.

**Insert a field puts a date field in as `{{ key | format_date: "long" }}`.** A date field is an email's own field with `format: "date"` (`emailDateFields`), an Account field of type date, or a Workspace field of type date. Everywhere a field goes in (a text, the subject and preview text, a block's settings) writes it through one function, `fieldToken` (variable-picker.tsx). Nothing changes at render: the bundle carries no schema (ADR 0107), so the SDK couldn't tell a date field from text, and the filter that already exists does the work.

**A Liquid output that prints one field is a chip, whatever its filters** (`fieldOutput`, field-output.ts). The chip shows the example as the email prints it ("ACME", "November 14, 2026", a time in the Brand's time zone) for the filters the editor knows (`format_date`, `upcase`, `downcase`, `capitalize`), and says them in its tooltip ("Name, in capitals: example ACME"). The Liquid is kept exactly as written.

**A date field's chip menu sets how it reads.** "Shown as" lists Long date, Short month, Numbers, With weekday and As your app sends it, each named by its example, the chip's own checked; choosing one rewrites only the chip's `format_date` style (a time zone it names stays). A chip whose filters aren't a date style says them ("Shown in capitals"). Changing the chip to another field keeps its filters, except the date ones, which go to a field that isn't a date, and a date field gets the long style if it had none. So an email written before this, with `{{ pickedUpAt }}`, is fixed by hand: click the chip, choose a style.

## Considered options

- **Format date fields automatically at render.** The bundle has no schema, so the SDK can't know which values are dates; compile could rewrite `{{ key }}` for them, but then the Liquid a developer reads wouldn't be what runs, and a field that's meant to print as sent couldn't.
- **Refuse a date-time for a `format: "date"` field.** Livery checks examples against the schema, never what the app sends (the SDK checks types at compile time), and an ISO time from `toISOString()` is the common case. `format_date` takes both.
- **Show filtered outputs as chips without the filter in words.** Hides the reason a chip prints "ACME" when the Workspace is "Acme".

## Consequences

- Emails that already print a date field bare keep printing what the app sends until someone picks a style in the chip's menu (or writes the filter).
- The chip menu's date styles mirror `DATE_FORMATS` in `filters.ts` (`DATE_STYLES` in field-output.ts): a new style goes in both.
- The editor shows examples through only the filters it knows; others leave the example as it is in the chip, and the preview shows the real thing.
