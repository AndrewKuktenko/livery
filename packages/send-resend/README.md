# @liverymail/send-resend

Delivers the emails [`liverymail`](https://github.com/AndrewKuktenko/livery/blob/main/packages/sdk/README.md) renders through Resend's HTTP API (`POST /emails`). It calls the API with plain `fetch`, so it adds no dependencies.

## Install

```sh
npm install liverymail @liverymail/send-resend
```

It needs Node 20.19 or later, like `liverymail`, and works from CommonJS through `require`.

## Use

```ts
import { resendAdapter } from "@liverymail/send-resend";
import { createLivery } from "liverymail";

export const livery = createLivery({
  apiKey: process.env.LIVERY_SEND_KEY!,
  adapter: resendAdapter({ apiKey: process.env.RESEND_API_KEY! }),
});
```

`livery.send()` renders the email, then the adapter posts it to Resend with the sender name, sender address and reply-to from the resolved Theme, the subject, the HTML and the plain text. Resend sends only from a domain you verified with it, so the Theme's sender address must be on one.

## Options

- `apiKey`: a Resend API key with sending access (`re_…`).
- `baseUrl`: Resend's API, `https://api.resend.com` by default. Set it only for a proxy in front of Resend.
- `fetch`: a custom `fetch`, for a proxy or tests. It defaults to the global one.

## The result

`deliver()` resolves with `{ id }`, Resend's ID for the email, and `send()` puts it in `result.delivery`. Resend takes or refuses the whole email, so the receipt has no `rejected` list.

When Resend answers with an error, such as a 403 for a domain it hasn't verified, `deliver()` rejects with `Resend returned 403: …` and Resend's own explanation, and `send()` resolves `{ ok: false, stage: "deliver", error }`. The message never repeats the API key.

## License

MIT
