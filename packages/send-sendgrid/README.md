# @liverymail/send-sendgrid

Delivers the emails [`liverymail`](https://github.com/AndrewKuktenko/livery/blob/main/packages/sdk/README.md) renders through SendGrid's v3 Mail Send API (`POST /v3/mail/send`). It calls the API with plain `fetch`, so it adds no dependencies.

## Install

```sh
npm install liverymail @liverymail/send-sendgrid
```

It needs Node 20.19 or later, like `liverymail`, and works from CommonJS through `require`.

## Use

```ts
import { sendgridAdapter } from "@liverymail/send-sendgrid";
import { createLivery } from "liverymail";

export const livery = createLivery({
  apiKey: process.env.LIVERY_SEND_KEY!,
  adapter: sendgridAdapter({ apiKey: process.env.SENDGRID_API_KEY! }),
});
```

`livery.send()` renders the email, then the adapter posts it to SendGrid with the sender name, sender address and reply-to from the resolved Theme, the subject, the plain text and the HTML. Every recipient of one `send()` gets the same email, as one SendGrid personalization. SendGrid sends only from a verified Sender Identity, so the Theme's sender address must be one, or be on an authenticated domain.

## Options

- `apiKey`: a SendGrid API key with Mail Send access (`SG.…`).
- `baseUrl`: SendGrid's API, `https://api.sendgrid.com` by default. A key of an EU regional subuser needs `https://api.eu.sendgrid.com`:

```ts
export const euAdapter = sendgridAdapter({
  apiKey: process.env.SENDGRID_API_KEY!,
  baseUrl: "https://api.eu.sendgrid.com",
});
```

- `fetch`: a custom `fetch`, for a proxy or tests. It defaults to the global one.

## The result

SendGrid answers `202 Accepted` with the email's ID in its `X-Message-Id` header: `deliver()` resolves with `{ id }`, and `send()` puts it in `result.delivery`.

When SendGrid answers with an error, such as a 403 for a sender it hasn't verified, `deliver()` rejects with `SendGrid returned 403: …` and SendGrid's own explanations, and `send()` resolves `{ ok: false, stage: "deliver", error }`. The message never repeats the API key.

## License

MIT
