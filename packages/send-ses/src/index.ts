/**
 * @liverymail/send-ses: a `liverymail` send adapter for Amazon SES. It calls the SES v2 `SendEmail`
 * API (https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html) with `fetch`,
 * signed with Signature Version 4 by aws4fetch, so it needs no AWS SDK.
 *
 * ```ts
 * import { createLivery } from "liverymail";
 * import { sesAdapter } from "@liverymail/send-ses";
 *
 * const livery = createLivery({
 *   apiKey: process.env.LIVERY_SEND_KEY!,
 *   adapter: sesAdapter({
 *     region: "eu-west-1",
 *     credentials: {
 *       accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
 *       secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
 *     },
 *   }),
 * });
 * ```
 */
import { AwsClient } from "aws4fetch";
import type { EmailAddress, SendAdapter } from "liverymail";

export interface AwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  /** Set for temporary credentials (STS, an IAM role). */
  sessionToken?: string;
}

export interface SesOptions {
  /** The SES region, such as `eu-west-1`. The sender's identity must be verified there. */
  region: string;
  /**
   * An access key, or a function that returns one. The function is called before each email,
   * so it can hand out rotated or temporary credentials (it should cache them itself).
   */
  credentials: AwsCredentials | (() => AwsCredentials | Promise<AwsCredentials>);
  /** An SES configuration set, for event publishing, suppression or a dedicated IP pool. */
  configurationSetName?: string;
  /** SES message tags put on every email, for sending events: letters, digits, `_` and `-`. */
  tags?: Record<string, string>;
  /** Inject a custom `fetch` for proxies, tests or unusual runtimes. Defaults to the global. */
  fetch?: typeof fetch;
}

const content = (data: string) => ({ Data: data, Charset: "UTF-8" });

export function sesAdapter(options: SesOptions): SendAdapter {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const url = `https://email.${options.region}.amazonaws.com/v2/email/outbound-emails`;
  const tags = Object.entries(options.tags ?? {}).map(([Name, Value]) => ({ Name, Value }));

  return {
    async deliver(email) {
      const credentials = await resolveCredentials(options.credentials);
      const signer = new AwsClient({ ...credentials, service: "ses", region: options.region });
      const body = JSON.stringify({
        FromEmailAddress: formatAddress(email.from),
        Destination: { ToAddresses: email.to },
        ...(email.replyTo ? { ReplyToAddresses: [formatAddress(email.replyTo)] } : {}),
        Content: {
          Simple: {
            Subject: content(email.subject),
            Body: {
              Html: content(email.html),
              ...(email.text === undefined ? {} : { Text: content(email.text) }),
            },
          },
        },
        ...(options.configurationSetName
          ? { ConfigurationSetName: options.configurationSetName }
          : {}),
        ...(tags.length > 0 ? { EmailTags: tags } : {}),
      });
      const signed = await signer.sign(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        // Signs every header (content-type too) and the body's SHA-256.
        aws: { allHeaders: true },
      });
      let response: Response;
      try {
        response = await fetchFn(signed);
      } catch (error) {
        throw new SesError("failed", "unreachable", `SES could not be reached: ${String(error)}`);
      }
      if (!response.ok) {
        // REST-JSON errors: the type in a header (`Type:namespace`), the message in the body.
        const code = (response.headers.get("x-amzn-errortype") ?? "unknown").split(":")[0]!;
        throw new SesError(
          kindOf(code, response.status),
          code,
          `SES refused the email (${String(response.status)} ${code}): ${await errorMessage(response)}`,
          response.status,
        );
      }
      // SES took the email: a body without an ID still means it was sent, so it never fails here.
      const sent = (await response.json().catch(() => ({}))) as { MessageId?: unknown };
      return typeof sent.MessageId === "string" ? { id: sent.MessageId } : {};
    },
  };
}

/**
 * What became of an email SES didn't take:
 *
 * - `rejected`: SES refused this email (`MessageRejected`, such as an unverified sender or a
 *   virus). Sending it again gets the same answer.
 * - `retryable`: SES is throttling (`Throttling`, or a 429 such as `TooManyRequestsException`),
 *   or failing itself (a 5xx, such as `InternalFailure` or `ServiceUnavailable`). Sending it
 *   again later may work.
 * - `failed`: anything else, such as wrong credentials, paused sending, an unverified domain or
 *   SES out of reach.
 */
export type SesErrorKind = "rejected" | "retryable" | "failed";

/**
 * Why SES didn't take the email. `deliver()` rejects with it, and `livery.send()` resolves
 * `{ ok: false, stage: "deliver", error }` with it as `error`.
 */
export class SesError extends Error {
  override readonly name = "SesError";
  readonly kind: SesErrorKind;
  /**
   * SES's error type, such as `MessageRejected`; `unknown` when SES's answer named none,
   * `unreachable` when no answer came, `credentials` when the credential provider failed.
   */
  readonly code: string;
  /** SES's HTTP status. Absent when there was no answer. */
  readonly status?: number;

  constructor(kind: SesErrorKind, code: string, message: string, status?: number) {
    super(message);
    this.kind = kind;
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

const THROTTLING = new Set(["Throttling", "ThrottlingException", "TooManyRequestsException"]);

function kindOf(code: string, status: number): SesErrorKind {
  if (code === "MessageRejected") return "rejected";
  if (status === 429 || status >= 500 || THROTTLING.has(code)) return "retryable";
  return "failed";
}

async function errorMessage(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  try {
    const parsed = JSON.parse(text) as { message?: unknown; Message?: unknown };
    const message = parsed.message ?? parsed.Message;
    if (typeof message === "string") return message;
  } catch {
    // Not JSON: a proxy or load balancer answered.
  }
  return text.slice(0, 200);
}

async function resolveCredentials(credentials: SesOptions["credentials"]): Promise<AwsCredentials> {
  if (typeof credentials !== "function") return credentials;
  try {
    return await credentials();
  } catch (error) {
    throw new SesError(
      "failed",
      "credentials",
      `The SES credential provider failed: ${String(error)}`,
    );
  }
}

/**
 * `"Name" <address>`. Line breaks in the name fold to spaces so a Theme value can't add a
 * header. SES takes only ASCII in the address header, so a name with other characters is sent as
 * RFC 2047 encoded-words instead of a quoted string.
 */
function formatAddress({ name, address }: EmailAddress): string {
  if (!name) return address;
  const folded = name.replaceAll(/[\r\n]+/g, " ");
  if (/[^\x20-\x7e]/.test(folded)) return `${encodedWords(folded)} <${address}>`;
  const quoted = folded.replaceAll(/["\\]/g, (char) => `\\${char}`);
  return `"${quoted}" <${address}>`;
}

/** 45 bytes are 60 base64 characters: with `=?UTF-8?B?` and `?=`, 72 of RFC 2047's 75. */
const WORD_BYTES = 45;

/** `=?UTF-8?B?…?=` words separated by spaces, each holding whole characters. */
function encodedWords(text: string): string {
  const encoder = new TextEncoder();
  const words: string[] = [];
  let bytes: number[] = [];
  for (const char of text) {
    const encoded = encoder.encode(char);
    if (bytes.length + encoded.length > WORD_BYTES) {
      words.push(encodedWord(bytes));
      bytes = [];
    }
    bytes.push(...encoded);
  }
  words.push(encodedWord(bytes));
  return words.join(" ");
}

const encodedWord = (bytes: number[]) => `=?UTF-8?B?${btoa(String.fromCharCode(...bytes))}?=`;
