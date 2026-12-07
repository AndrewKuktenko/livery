/**
 * Amazon SNS messages, as SNS posts them to an HTTPS subscriber, with their signatures checked
 * (https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html). Built-in
 * sending's bounce and complaint notifications arrive this way (docs/adr/0059).
 *
 * A message is trusted only when it's signed by the certificate at its `SigningCertURL`, that URL
 * is an SNS host's (`sns.<region>.amazonaws.com`, over HTTPS, a `.pem`), and it names the one
 * topic this Livery subscribed to. Certificates are fetched through an injectable `fetch` and kept.
 */
import { verify, X509Certificate, type KeyObject } from "node:crypto";

export interface SnsMessage {
  Type: "Notification" | "SubscriptionConfirmation" | "UnsubscribeConfirmation";
  MessageId: string;
  TopicArn: string;
  Message: string;
  Timestamp: string;
  Subject?: string;
  SubscribeURL?: string;
  Token?: string;
}

export class SnsError extends Error {
  override readonly name = "SnsError";
}

/** SNS's own hosts: certificates and subscription links come only from these. */
const SNS_HOST = /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/;

/** Whether `url` is an SNS host's HTTPS URL. */
export function isSnsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && SNS_HOST.test(parsed.hostname) && !parsed.port;
  } catch {
    return false;
  }
}

const SIGNED_FIELDS: Record<SnsMessage["Type"], readonly (keyof SnsMessage)[]> = {
  Notification: ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"],
  SubscriptionConfirmation: [
    "Message",
    "MessageId",
    "SubscribeURL",
    "Timestamp",
    "Token",
    "TopicArn",
    "Type",
  ],
  UnsubscribeConfirmation: [
    "Message",
    "MessageId",
    "SubscribeURL",
    "Timestamp",
    "Token",
    "TopicArn",
    "Type",
  ],
};

/** What SNS signs: each field present, as `name\nvalue\n`, in this order. */
export function stringToSign(message: SnsMessage): string {
  return SIGNED_FIELDS[message.Type]
    .filter((field) => message[field] !== undefined)
    .map((field) => `${field}\n${String(message[field])}\n`)
    .join("");
}

export interface SnsVerifier {
  /** Parses and checks a request body; throws `SnsError` for anything not from the topic. */
  verify(body: string): Promise<SnsMessage>;
}

export function snsVerifier(settings: { topicArn: string; fetch?: typeof fetch }): SnsVerifier {
  const fetchFn = settings.fetch ?? globalThis.fetch;
  const certificates = new Map<string, Promise<KeyObject>>();

  function certificate(url: string): Promise<KeyObject> {
    let found = certificates.get(url);
    if (!found) {
      found = (async () => {
        const response = await fetchFn(url);
        if (!response.ok) throw new SnsError(`The signing certificate answered ${response.status}`);
        return new X509Certificate(await response.text()).publicKey;
      })();
      found.catch(() => certificates.delete(url));
      // A few topics' certificates at most; SNS rotates them rarely.
      if (certificates.size >= 20) certificates.delete(certificates.keys().next().value!);
      certificates.set(url, found);
    }
    return found;
  }

  return {
    async verify(body) {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(body) as Record<string, unknown>;
      } catch {
        throw new SnsError("Not an SNS message");
      }
      const type = parsed.Type;
      if (typeof type !== "string" || !(type in SIGNED_FIELDS)) {
        throw new SnsError("Not an SNS message");
      }
      const message = parsed as unknown as SnsMessage;
      for (const field of SIGNED_FIELDS[message.Type]) {
        const value = parsed[field];
        if (field !== "Subject" && typeof value !== "string") {
          throw new SnsError(`The message has no ${field}`);
        }
      }
      if (message.TopicArn !== settings.topicArn) {
        throw new SnsError("The message is from another topic");
      }
      const certUrl = parsed.SigningCertURL;
      if (
        typeof certUrl !== "string" ||
        !isSnsUrl(certUrl) ||
        !new URL(certUrl).pathname.endsWith(".pem")
      ) {
        throw new SnsError("The signing certificate isn't SNS's");
      }
      const algorithm =
        parsed.SignatureVersion === "1"
          ? "sha1"
          : parsed.SignatureVersion === "2"
            ? "sha256"
            : undefined;
      if (!algorithm || typeof parsed.Signature !== "string") {
        throw new SnsError("The message isn't signed");
      }
      let key: KeyObject;
      try {
        key = await certificate(certUrl);
      } catch (error) {
        throw error instanceof SnsError
          ? error
          : new SnsError(`The signing certificate couldn't be read: ${String(error)}`);
      }
      const signed = verify(
        algorithm,
        Buffer.from(stringToSign(message)),
        key,
        Buffer.from(parsed.Signature, "base64"),
      );
      if (!signed) throw new SnsError("The signature doesn't match");
      if (message.SubscribeURL !== undefined && !isSnsUrl(message.SubscribeURL)) {
        throw new SnsError("The subscription link isn't SNS's");
      }
      return message;
    },
  };
}
