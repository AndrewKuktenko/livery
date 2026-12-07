/**
 * Livery's SES sender: one email per call through the SES v2 `SendEmail` API
 * (https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html), signed with
 * Signature Version 4 by aws4fetch over an injectable `fetch`, as the R2 store does
 * (docs/adr/0019), so tests run the real signing code against a fake SES with no network.
 */
import { AwsClient } from "aws4fetch";
import { MailError, type MailSender } from "./mail.ts";

export interface AwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  /** Set for temporary credentials (STS, an IAM role). */
  sessionToken?: string;
}

export interface SesSettings {
  /** The SES region, such as `eu-west-1`. The From domain must be verified there. */
  region: string;
  credentials: AwsCredentials;
  /** An SES configuration set, for event publishing and suppression settings. */
  configurationSet?: string;
  /** Inject a custom `fetch` for tests. Defaults to the global. */
  fetch?: typeof fetch;
}

const content = (data: string) => ({ Data: data, Charset: "UTF-8" });

export function sesSender(settings: SesSettings): MailSender {
  const fetchFn = settings.fetch ?? globalThis.fetch;
  const awsSigner = new AwsClient({
    ...settings.credentials,
    service: "ses",
    region: settings.region,
  });
  const url = `https://email.${settings.region}.amazonaws.com/v2/email/outbound-emails`;

  return {
    async send(mail) {
      const body = JSON.stringify({
        FromEmailAddress: mail.from,
        Destination: { ToAddresses: [mail.to] },
        ...(mail.replyTo ? { ReplyToAddresses: [mail.replyTo] } : {}),
        Content: {
          Simple: {
            Subject: content(mail.subject),
            Body: {
              Text: content(mail.text),
              ...(mail.html === undefined ? {} : { Html: content(mail.html) }),
            },
          },
        },
        ...(settings.configurationSet ? { ConfigurationSetName: settings.configurationSet } : {}),
        ...(mail.tags
          ? { EmailTags: Object.entries(mail.tags).map(([Name, Value]) => ({ Name, Value })) }
          : {}),
      });
      // Signs every header and the body's SHA-256.
      const signed = await awsSigner.sign(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        aws: { allHeaders: true },
      });

      let response: Response;
      try {
        response = await fetchFn(signed);
      } catch (error) {
        throw new MailError("unreachable", `SES could not be reached: ${String(error)}`);
      }
      if (!response.ok) {
        // REST-JSON errors: the type in a header (`Type:namespace`), the message in the body.
        const type = (response.headers.get("x-amzn-errortype") ?? "unknown").split(":")[0]!;
        const message = await errorMessage(response);
        throw new MailError(
          type,
          `SES refused the email (${String(response.status)} ${type}): ${message}`,
        );
      }
      // It was accepted: a body that isn't JSON only means no ID, never a failed send.
      const sent = (await response.json().catch(() => ({}))) as { MessageId?: string };
      return { messageId: sent.MessageId ?? "" };
    },
  };
}

async function errorMessage(response: Response): Promise<string> {
  const text = await response.text();
  try {
    const parsed = JSON.parse(text) as { message?: string; Message?: string };
    return parsed.message ?? parsed.Message ?? text;
  } catch {
    return text;
  }
}
