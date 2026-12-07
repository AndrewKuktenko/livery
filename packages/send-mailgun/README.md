# @liverymail/send-mailgun

Delivers the emails [`liverymail`](https://github.com/AndrewKuktenko/livery/blob/main/packages/sdk/README.md) renders through Mailgun's HTTP API (`POST /v3/<domain>/messages`). It calls the API with plain `fetch`, so it adds no dependencies.

## Install

```sh
npm install liverymail @liverymail/send-mailgun
```

It needs Node 20.19 or later, like `liverymail`, and works from CommonJS through `require`.

## Use

```ts
import { mailgunAdapter } from "@liverymail/send-mailgun";
import { createLivery } from "liverymail";

export const livery = createLivery({
  apiKey: process.env.LIVERY_SEND_KEY!,
  adapter: mailgunAdapter({
    apiKey: process.env.MAILGUN_API_KEY!,
    domain: "mg.example.com",
  }),
});
```

`livery.send()` renders the email, then the adapter posts it to Mailgun with the sender name, sender address and reply-to from the resolved Theme, the subject, the HTML and the plain text. Mailgun sends only from a domain you verified with it, so the Theme's sender address must be on one.

## Options

- `apiKey`: a Mailgun sending API key (for one domain) or a private API key.
- `domain`: your sending domain in Mailgun, such as `mg.example.com`.
- `baseUrl`: Mailgun's API. It defaults to the US region; a domain in the EU region needs `https://api.eu.mailgun.net`:

```ts
export const euAdapter = mailgunAdapter({
  apiKey: process.env.MAILGUN_API_KEY!,
  domain: "mg.example.eu",
  baseUrl: "https://api.eu.mailgun.net",
});
```

- `fetch`: a custom `fetch`, for a proxy or tests. It defaults to the global one.

## The result

`deliver()` resolves with `{ id }`, Mailgun's ID for the email, and `send()` puts it in `result.delivery`. Mailgun takes or refuses the whole email, so the receipt has no `rejected` list.

When Mailgun answers with an error, such as a 401 for a wrong key, `deliver()` rejects with `Mailgun returned 401: …` and Mailgun's own explanation, and `send()` resolves `{ ok: false, stage: "deliver", error }`.

## Write your own adapter

An adapter is any object with one method, `deliver(email)`. `email` has `from` and `replyTo?` (each `{ name?, address }`), `to` (a list), `subject`, `html` and `text?`. Resolve with a receipt (`{ id?, rejected? }`), or throw when the provider refuses: `send()` turns the error into `{ ok: false, stage: "deliver" }`. The types are `SendAdapter`, `OutgoingEmail` and `DeliveryReceipt` from `liverymail`. For Postmark, for example:

```ts
import type { EmailAddress, SendAdapter } from "liverymail";

/** `"Name" <address>`, or the bare address: `from` and `replyTo` have the same shape. */
const formatted = ({ name, address }: EmailAddress) =>
  name ? `${JSON.stringify(name)} <${address}>` : address;

export const postmarkAdapter: SendAdapter = {
  async deliver(email) {
    const response = await fetch("https://api.postmarkapp.com/email", {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "x-postmark-server-token": process.env.POSTMARK_SERVER_TOKEN!,
      },
      body: JSON.stringify({
        From: formatted(email.from),
        To: email.to.join(", "),
        ReplyTo: email.replyTo && formatted(email.replyTo),
        Subject: email.subject,
        HtmlBody: email.html,
        TextBody: email.text,
      }),
    });
    // Throw when the provider refuses: send() resolves { ok: false, stage: "deliver" }.
    if (!response.ok) throw new Error(`Postmark answered ${response.status}`);
    const { MessageID } = (await response.json()) as { MessageID: string };
    return { id: MessageID };
  },
};
```

Pass it as `adapter` to `createLivery`.

## License

MIT
