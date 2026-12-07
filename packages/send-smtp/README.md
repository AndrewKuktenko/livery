# @liverymail/send-smtp

Delivers the emails [`liverymail`](https://github.com/AndrewKuktenko/livery/blob/main/packages/sdk/README.md) renders through any SMTP server, with [Nodemailer](https://nodemailer.com).

## Install

Nodemailer is a peer dependency, so install it beside the adapter:

```sh
npm install liverymail @liverymail/send-smtp nodemailer
```

It needs Node 20.19 or later, like `liverymail`, and works from CommonJS through `require`.

## Use

```ts
import { smtpAdapter } from "@liverymail/send-smtp";
import { createLivery } from "liverymail";

export const livery = createLivery({
  apiKey: process.env.LIVERY_SEND_KEY!,
  adapter: smtpAdapter(process.env.SMTP_URL!), // such as smtps://user:pass@smtp.example.com:465
});
```

`livery.send()` renders the email, then the adapter sends it with the sender name, sender address and reply-to from the resolved Theme, the subject, the HTML and the plain text.

## Options

`smtpAdapter()` takes an SMTP URL, `smtp://` or `smtps://` (TLS from the start, usually port 465), with the user and password in it. It throws a `TypeError` at once for a string that isn't one, without repeating the string, which may hold a password.

Or it takes [Nodemailer's SMTP options](https://nodemailer.com/smtp/), for a connection pool, TLS settings or OAuth2:

```ts
export const adapter = smtpAdapter({
  host: "smtp.example.com",
  port: 465,
  secure: true,
  auth: { user: process.env.SMTP_USER!, pass: process.env.SMTP_PASSWORD! },
  pool: true, // keep connections open between sends
});
```

## The result

`deliver()` resolves with a receipt: `id`, the server's Message-ID, and `rejected`, the recipients the server refused while it took the email for the others. `send()` puts the receipt in `result.delivery`:

```ts
const result = await livery.send({
  template: "booking.confirmed",
  data: { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
  to: ["ada@example.com", "grace@example.com"],
});

if (result.ok && result.delivery.rejected) {
  // The server took the email for the others and refused these.
  console.warn("SMTP refused", result.delivery.rejected);
}
```

When the server refuses the email or every recipient, or can't be reached, `deliver()` rejects and `send()` resolves `{ ok: false, stage: "deliver", error }` with Nodemailer's error.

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
