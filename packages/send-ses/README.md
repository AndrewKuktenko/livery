# @liverymail/send-ses

Delivers the emails [`liverymail`](https://github.com/AndrewKuktenko/livery/blob/main/packages/sdk/README.md) renders through Amazon SES, with the SES v2 [`SendEmail`](https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html) API. It signs each request with Signature Version 4 through [aws4fetch](https://github.com/mhart/aws4fetch) and sends it with `fetch`, so it needs no AWS SDK.

## Install

```sh
npm install liverymail @liverymail/send-ses
```

It needs Node 20.19 or later, like `liverymail`, and works from CommonJS through `require`.

## Use

```ts
import { sesAdapter } from "@liverymail/send-ses";
import { createLivery } from "liverymail";

export const livery = createLivery({
  apiKey: process.env.LIVERY_SEND_KEY!,
  adapter: sesAdapter({
    region: "eu-west-1",
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
    },
    configurationSetName: "transactional",
  }),
});
```

`livery.send()` renders the email, then the adapter sends it to SES as a simple email: the sender name, sender address and reply-to from the resolved Theme, the subject, the HTML and the plain text. SES sends only from an identity you verified in that region, so the Theme's sender address must be on one. A sender name with characters outside ASCII is sent MIME-encoded, as SES requires.

The IAM user or role needs `ses:SendEmail` on the identity (and on the configuration set, when you name one).

## Options

- `region`: the SES region, such as `eu-west-1`. The adapter calls `https://email.<region>.amazonaws.com`.
- `credentials`: an access key, `{ accessKeyId, secretAccessKey, sessionToken? }`, or a function that returns one, or a promise of one. The function is called before each email, so temporary credentials that rotate (an IAM role, STS) are picked up. It should cache them itself; `fromNodeProviderChain()` from `@aws-sdk/credential-providers` is such a function and can be passed as it is.

```ts
export const roleAdapter = sesAdapter({
  region: "eu-west-1",
  // Called before each email, so credentials an IAM role rotates are picked up.
  credentials: async () => ({
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
    sessionToken: process.env.AWS_SESSION_TOKEN!,
  }),
  tags: { app: "roomwick" },
});
```

- `configurationSetName`: an SES configuration set, for event publishing, suppression or a dedicated IP pool.
- `tags`: SES message tags put on every email, which appear in its sending events. Names and values are letters, digits, `_` and `-`.
- `fetch`: a custom `fetch`, for a proxy or tests. It defaults to the global one.

## The result

`deliver()` resolves with `{ id }`, SES's message ID, and `send()` puts it in `result.delivery`. SES takes or refuses the whole email, so the receipt has no `rejected` list.

When SES doesn't take the email, `deliver()` rejects with an `SesError` and `send()` resolves `{ ok: false, stage: "deliver", error }` with it; neither throws at you. The error's `kind` says what to do:

- `"rejected"`: SES refused this email (`MessageRejected`). Sending it again gets the same answer.
- `"retryable"`: SES is throttling (`Throttling`, or a 429 such as `TooManyRequestsException`), or failing itself (a 5xx such as `InternalFailure` or `ServiceUnavailable`). Try again later.
- `"failed"`: anything else, such as wrong credentials, paused sending, an unverified domain, or SES out of reach.

`code` is SES's error type (`unreachable` when SES couldn't be reached, `credentials` when the credential function failed), `status` its HTTP status, and `message` SES's explanation.

```ts
import { SesError } from "@liverymail/send-ses";

export async function sendConfirmation(to: string, retryLater: () => void) {
  const result = await livery.send({
    template: "booking.confirmed",
    data: { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
    to,
  });

  if (!result.ok && result.stage === "deliver" && result.error instanceof SesError) {
    // "rejected": SES refused this email. "retryable": SES is throttling or down. "failed": the rest.
    if (result.error.kind === "retryable") retryLater();
    else console.error(result.error.code, result.error.message);
  }
  return result;
}
```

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
