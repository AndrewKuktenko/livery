# liverymail

The Livery SDK renders your Livery emails inside your own process and sends them through the email provider you already use. The data you pass to `render()` and `send()` never leaves your process.

The SDK downloads the published Bundle (every Template's compiled email for the Workspace, with its Theme and details), checks its signature, and keeps it up to date in the background. Rendering is local and needs no call to Livery.

New to Livery? The [repository README](https://github.com/AndrewKuktenko/livery/blob/main/README.md) explains the flow from code to inbox.

## Install

```sh
npm install liverymail zod
npm install --save-dev @liverymail/cli
```

Your Templates file needs Zod 4.2 or later. If your app is on Zod 3 and can't move, don't install Zod 4 as `zod`; [An app on Zod 3](https://github.com/AndrewKuktenko/livery/blob/main/packages/cli/README.md#an-app-on-zod-3) shows what to install instead.

You also need a send adapter to deliver email: [`@liverymail/send-smtp`](https://github.com/AndrewKuktenko/livery/blob/main/packages/send-smtp/README.md), [`@liverymail/send-mailgun`](https://github.com/AndrewKuktenko/livery/blob/main/packages/send-mailgun/README.md), [`@liverymail/send-ses`](https://github.com/AndrewKuktenko/livery/blob/main/packages/send-ses/README.md), [`@liverymail/send-resend`](https://github.com/AndrewKuktenko/livery/blob/main/packages/send-resend/README.md) or [`@liverymail/send-sendgrid`](https://github.com/AndrewKuktenko/livery/blob/main/packages/send-sendgrid/README.md), or [your own](#send).

## Node and TypeScript

- Node 20.19 or later. The CLI needs Node 22.18 or later, because it loads your TypeScript Templates file.
- The package is ESM only. CommonJS code loads it with `require`, on Node 20.19 or later in the 20 line and on 22.12 or later. On Node 20, and on 22 before 22.13, Node prints an `ExperimentalWarning` the first time; that's expected.

```js
const { createLivery } = require("liverymail");
```

- TypeScript that compiles to CommonJS needs TypeScript 5.8 or later and this setting. With `"module": "node16"`, TypeScript refuses the import (error TS1479).

```json
{
  "compilerOptions": {
    "module": "nodenext",
    "moduleResolution": "nodenext"
  }
}
```

## Define your Templates

A Template is one kind of email: a key, a schema for its variables and a sample payload. Define them in your own code, in `livery.templates.ts`, and export each one:

```ts
import { defineTemplate } from "liverymail";
import { z } from "zod";

export const bookingConfirmed = defineTemplate({
  key: "booking.confirmed",
  schema: z.object({
    firstName: z.string(),
    reference: z.string(),
    checkIn: z.iso.date(),
    nights: z.number().int().positive(),
  }),
  sample: { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
});
```

- `key` is dotted and lowercase.
- `schema` is any [Standard Schema](https://standardschema.dev). `livery push` sends it to Livery as JSON Schema, which needs Zod 4.2 or later (or another library with a Standard JSON Schema converter). Payloads are JSON, so write dates as `z.iso.date()` or `z.iso.datetime()`, not `z.date()`.
- `sample` must match the schema and cover every variable the Slots print, because previews and the publish checks render it.
- Your Account may define fields every email can read, such as `move_out_date` (`GET /v1/templates` lists them as `accountFields`). Send them in `data` with any email; to have them typed, declare the key in the schema with the Account's type. `livery push` refuses a different type.

`livery push` sends these definitions to Livery. Operators then write the copy (the Slots) in the Livery editor, and a person publishes. See the [CLI README](https://github.com/AndrewKuktenko/livery/blob/main/packages/cli/README.md).

## Create the SDK

Create one SDK when your app starts and reuse it:

```ts
import { smtpAdapter } from "@liverymail/send-smtp";
import { createLivery } from "liverymail";
import type * as templates from "./livery.templates.ts";

export const livery = createLivery<typeof templates>({
  apiKey: process.env.LIVERY_SEND_KEY!,
  adapter: smtpAdapter(process.env.SMTP_URL!),
});
```

- `apiKey` is a send key (`lv_live_send_…`, or `lv_test_send_…` for a test key; keys made before v3 read `lv_sdk_…`). A Manager creates one under Settings → Keys, "For sending from your app". It can only read published Bundles and report errors. `createLivery` throws for an empty key, and for a developer key (`lv_live_developer_…`, or `lv_cli_…`), which can write drafts and doesn't belong in an app.
- An Account's Owners and Admins can make an Account send key instead (Account → Keys), which works for every Workspace of the Account. It needs `workspace`, the Workspace's ID or slug: `createLivery({ apiKey, workspace: "fernwick-house" })`, one SDK per Workspace. Named by ID, the SDK accepts only Bundles signed for that Workspace; named by slug, the first Bundle it accepts fixes the Workspace.
- `createLivery<typeof templates>` types each Template's `data` from its schema, so a missing or misspelled variable is a compile error. The import is type-only: your schemas and Zod aren't loaded when you send. Nothing checks `data` at runtime.

### Local development

`pnpm dev` in the Livery repository runs the API on `http://localhost:8787`. On start it prints one JSON line with an SDK key (`dev.sdkKey`) and the public key it signs Bundles with (`publicKeys`). Point the SDK at it:

```ts
export const livery = createLivery<typeof templates>({
  apiKey: process.env.LIVERY_SEND_KEY!,
  baseUrl: "http://localhost:8787",
  publicKeys: JSON.parse(process.env.LIVERY_PUBLIC_KEYS!),
});
```

Set `LIVERY_SEND_KEY` to `dev.sdkKey` and `LIVERY_PUBLIC_KEYS` to the `publicKeys` object, such as `{"dev":"zO5NODw7VmBdpATohpAOdvEuu6jTN1utTeJLFTdR7RA"}`. Both change each time `pnpm dev` starts, because its database lives in memory. The SDK doesn't read `LIVERY_PUBLIC_KEYS` itself; only the `publicKeys` option counts.

- `baseUrl` is the Livery API. It defaults to Livery's hosted API. A path is kept: `https://example.com/livery` calls `https://example.com/livery/v1/bundle`.
- `publicKeys` maps a key ID to a raw Ed25519 public key (base64url). The SDK runs only Bundles signed by one of them. It defaults to Livery's own keys, so set it only for a local or self-hosted API. It replaces the defaults; it doesn't add to them.

## render()

```ts
const email = await livery.render({
  template: "booking.confirmed",
  data: { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
  locale: "fr-CA", // tries fr-CA, then fr, then en-US
});
// email.subject: "Réservation B-1042 confirmée"
// email.html:    the whole email, ready to send
// email.text:    its plain-text version, starting "Bonjour Ada, à bientôt pour 3 nuits."
// email.from:    { name: "Roomwick", address: "bookings@roomwick.example" }, from the Theme
// email.replyTo: { address: "help@roomwick.example" }, the same shape, from the Theme
// email.locale:  "fr", the first locale in the chain that has copy
// email.version: 1, the published Version that rendered
```

What it takes:

- `template` and `data`: the Template key and its payload. Top-level keys are Liquid variables. Every Slot can also read the Theme as `{{ theme.<field> }}` (such as `{{ theme.senderName }}`) and the Workspace details as `{{ workspace.<field> }}` (such as `{{ workspace.phone }}`, empty when not filled in), so the payload needn't carry them. They are the ones at the last publish. A payload with its own top-level `theme` or `workspace` key is read instead, so don't send those keys unless the Slots mean yours.
- `locale` (optional, default en-US): the recipient's locale. `fr_ca` works too. A locale with no copy falls back along its Locale chain: `fr-CA`, then `fr`, then `en-US`.
- `timeZone` (optional): an IANA time zone such as `America/New_York`, for the dates the email prints. Without it, dates print in the Theme's time zone, and without that in UTC, never in your server's. A date with no time, such as `2027-05-12`, always prints as written.

What it returns: `subject`, `html`, `text`, `from` and `replyTo` (each `{ name?, address }`, absent when the Theme leaves it empty; `replyTo` has no `name`, as the Theme has only a reply-to address), `locale` (the locale that rendered), `version` (the Version that rendered), and `unknownLocale`, only when the `locale` you passed isn't a locale tag:

```ts
const email = await livery.render({
  template: "booking.confirmed",
  data: { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
  locale: "french", // not a locale tag
});
// email.unknownLocale: "french", so en-US rendered
```

`render()` rejects when the email can't render: no Bundle (`NoBundleError`), a Template the published Version doesn't have (`MissingEntryError`), or a Liquid error or render limit.

### Dates and money in Slots

Slots format dates and amounts with two filters, in the locale that rendered and, for dates, in the render's time zone (the `timeZone` option, else the Theme's, else UTC). Pass dates as ISO 8601 strings, Dates or epoch milliseconds, and amounts as numbers in major units.

| Slot | en-US | fr |
| --- | --- | --- |
| `{{ paidAt \| format_date }}` (`medium`) | May 12, 2026 | 12 mai 2026 |
| `{{ paidAt \| format_date: "short" }}` | 5/12/26 | 12/05/2026 |
| `{{ paidAt \| format_date: "long" }}` | May 12, 2026 | 12 mai 2026 |
| `{{ paidAt \| format_date: "full" }}` | Tuesday, May 12, 2026 | mardi 12 mai 2026 |
| `{{ paidAt \| format_date: "weekday" }}` | Tuesday | mardi |
| `{{ paidAt \| format_date: "time" }}` | 9:30 AM | 09:30 |
| `{{ total \| format_currency: "EUR" }}` | €1,234.50 | 1 234,50 € |

A second argument to `format_date` names a time zone for that date alone: `{{ paidAt | format_date: "time", "Europe/Paris" }}`. Put the pieces together in each locale's own words, such as `{{ startsAt | format_date: "full" }} from {{ startsAt | format_date: "time" }} to {{ endsAt | format_date: "time" }}`. An unknown style, time zone or currency fails the publish check.

## send()

`send()` renders, then hands the email to the adapter:

```ts
const result = await livery.send({
  template: "booking.confirmed",
  data: { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
  to: "Ada Penhallow <ada@example.com>",
});

if (result.ok) {
  console.log("sent", result.delivery.id, "from Version", result.version);
} else {
  // "render": Livery's side (no bundle, unknown Template). "deliver": the adapter or provider.
  console.error(`couldn't send at the ${result.stage} stage:`, result.error.message);
}
```

- It takes what `render()` takes, plus `to`: one address or a list, each `ada@example.com` or `Ada <ada@example.com>`.
- The sender and reply-to come from the resolved Theme; `send()` has no `from` option.
- It never throws (outside `strict` mode). It resolves `{ ok: true, version, delivery, unknownLocale? }`, where `delivery` is the adapter's receipt (`id`, and `rejected` for recipients the provider refused while taking the email for the others), or `{ ok: false, stage, error }`.
- `stage: "render"` is a failure on Livery's side: no Bundle, an unknown Template, a Liquid error. `stage: "deliver"` is yours: no adapter, no sender address in the Theme, no or invalid recipients, or the provider refused.

An adapter is an object with one method, `deliver(email)`, that resolves with a receipt or throws. The [send-smtp README](https://github.com/AndrewKuktenko/livery/blob/main/packages/send-smtp/README.md#write-your-own-adapter) has an example for Postmark.

## strict

`strict: true` renders the way the publish checks do. Use it in CI and staging, never in production:

- A variable the data lacks throws (unless the Slot only tests it with `if` or `unless`, or gives it a `default`). Without `strict` it renders blank.
- A `locale` that isn't a locale tag throws a `RangeError`.
- `send()` throws for these and for a missing Bundle, instead of resolving `{ ok: false, stage: "render" }`. Delivery failures are still results.

## Snapshots for CI

`livery snapshot` writes the published Bundle, with its signature, to `livery.snapshot.json`. Load that file to render with no network and no polling, for tests in CI or offline:

```ts
import { createLivery } from "liverymail";
import type * as templates from "./livery.templates.ts";

const livery = createLivery<typeof templates>({ snapshot: "livery.snapshot.json", strict: true });

// Throws if a Slot reads a variable this data lacks.
const email = await livery.render({
  template: "booking.confirmed",
  data: { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
});
```

A snapshot mode SDK takes no `apiKey`, `baseUrl` or `cacheDir`. It still checks the file's signature, so pass `publicKeys` for a snapshot of a local or self-hosted Livery.

## onError

The SDK keeps sending through problems it can absorb. `onError` tells you about each of them, in one place:

```ts
export const livery = createLivery<typeof templates>({
  apiKey: process.env.LIVERY_SEND_KEY!,
  onError(error, event) {
    // event.type is "poll" or "render". Neither argument holds recipient data.
    console.warn(`Livery ${event.type}: ${error.message}`);
  },
});
```

- `poll`: fetching or checking a new Bundle failed. The last good one stays in use, and the next poll retries.
- `render`: `send()` couldn't render and resolved `{ ok: false, stage: "render" }`. The event has `template`.

It isn't called when `render()` throws, since you already have the error. An error thrown by the hook is ignored.

Livery also counts these: the SDK posts the Template key, Version and error class (never the message or the data) to your Workspace's alerts page, in batches every 10 seconds.

## Polling and the disk cache

- The SDK checks for a new Version about once a minute. Each request may take `requestTimeoutMs` (default 10 seconds). Until the first Bundle arrives, `render()` and `send()` wait for it.
- It keeps the last good Bundle on disk, so a restart while Livery is down still renders. By default the cache is `liverymail-<your user ID>` in the OS temp directory, readable only by you; the SDK refuses a directory that other users can write to. Set `cacheDir` to another directory, or to `false` to turn the cache off. The file is checked like a download, so a damaged or altered one is ignored.
- The SDK never goes back a Version, from the network or from the cache. A rollback in Livery publishes a new, higher Version.
- `livery.loadedVersion()` is the Version the SDK renders, or `undefined` while no Bundle is loaded yet. Use it for a readiness check.
- `livery.close()` stops polling and posts any pending error reports. Polling alone doesn't keep your process alive.

## Errors

| Error | When | What to do |
| --- | --- | --- |
| `TypeError` from `createLivery` | The key is empty, is a developer key, or isn't a Livery key; `baseUrl` isn't an http or https URL; a `publicKeys` value isn't a 43-character key. | Fix the option the message names. |
| `NoBundleError` | No Bundle could be loaded. The message says why, and `cause` holds the original error. | See below. |
| `MissingEntryError` | The published Version has no such Template. | Push it, write its Slots and publish. |
| `RenderLimitError` | Rendering hit the engine's time or memory limit, usually because `data` is very large. | Send less data, or loop over fewer items in the Slot. |
| `RangeError` | `strict` mode got a `locale` that isn't a locale tag. | Pass a tag such as `fr` or `en-US`. |
| A Liquid error, such as `undefined variable: reference` | `strict` mode, and `data` lacks a variable a Slot prints. | Add it to `data`, or give it a `default` in the Slot. |

`NoBundleError` messages you may see:

- `Couldn't reach Livery at https://… (ECONNREFUSED)`: the API isn't running at `baseUrl`, or the network is down.
- `Livery answered 401 for GET …/v1/bundle: Missing or unknown API key. Check the send key; it may have been revoked.`: the key is wrong or revoked.
- `Livery answered 404 for GET …/v1/bundle: Nothing has been published yet`: push your Templates, write their Slots and publish.
- `Livery answered 400 for GET …/v1/bundle: This is an Account key: name the Workspace…`: pass `workspace` with an Account send key.
- `Bundle manifest is signed with key "dev", which this SDK doesn't trust.`: the API signs with a key you didn't pass in `publicKeys`. Against `pnpm dev`, pass the `publicKeys` it printed this time it started.
- `… is signed for Workspace …, not this API key's Workspace …`: the Bundle belongs to another Workspace. The SDK refuses it.

## License

MIT
