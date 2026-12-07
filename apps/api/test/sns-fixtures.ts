import { execFileSync } from "node:child_process";
import { createPrivateKey, randomUUID, sign, type KeyObject } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A stand-in for Amazon SNS in the tests (docs/adr/0059): a certificate generated on this machine
 * with `openssl`, served at an SNS-looking URL by an injected `fetch`, and messages signed with
 * its private key the way SNS signs them. Nothing reaches AWS.
 */

/** An SNS message as SNS posts it, before its signature fields. */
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

/**
 * What SNS signs, written here from AWS's documentation rather than taken from the API
 * (https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html), so the test
 * checks the API's reading of it: each of these fields the message has, as `name\nvalue\n`, in
 * this order (a notification's Subject only when it has one).
 */
function stringToSign(message: SnsMessage): string {
  const fields: (keyof SnsMessage)[] =
    message.Type === "Notification"
      ? ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"]
      : ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"];
  return fields
    .filter((field) => message[field] !== undefined)
    .map((field) => `${field}\n${String(message[field])}\n`)
    .join("");
}

/** The topic the tests' API subscribes to. */
export const TEST_TOPIC_ARN = "arn:aws:sns:us-east-1:000000000000:livery-ses-notifications";
/** Where the tests' certificate is served, as SNS serves its own. */
export const TEST_CERT_URL =
  "https://sns.us-east-1.amazonaws.com/SimpleNotificationService-0000000000000000000000.pem";

let generated: { certificate: string; privateKey: KeyObject } | undefined;

/** A self-signed certificate and its key, made once per test process. */
export function testCertificate(): { certificate: string; privateKey: KeyObject } {
  if (!generated) {
    const dir = mkdtempSync(join(tmpdir(), "livery-sns-"));
    try {
      execFileSync(
        "openssl",
        [
          "req",
          "-x509",
          "-newkey",
          "rsa:2048",
          "-nodes",
          "-days",
          "2",
          "-subj",
          "/CN=sns.amazonaws.com",
          "-keyout",
          join(dir, "key.pem"),
          "-out",
          join(dir, "cert.pem"),
        ],
        { stdio: "ignore" },
      );
      generated = {
        certificate: readFileSync(join(dir, "cert.pem"), "utf8"),
        privateKey: createPrivateKey(readFileSync(join(dir, "key.pem"))),
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return generated;
}

/** Signs `message` as SNS does (SignatureVersion 2, SHA256withRSA) and returns the body it posts. */
export function signedSnsBody(
  message: SnsMessage,
  options: { certUrl?: string; key?: KeyObject; signatureVersion?: "1" | "2" } = {},
): string {
  const version = options.signatureVersion ?? "2";
  const signature = sign(
    version === "1" ? "sha1" : "sha256",
    Buffer.from(stringToSign(message)),
    options.key ?? testCertificate().privateKey,
  ).toString("base64");
  return JSON.stringify({
    ...message,
    SignatureVersion: version,
    Signature: signature,
    SigningCertURL: options.certUrl ?? TEST_CERT_URL,
  });
}

/** An SNS notification of an SES event (event publishing through a configuration set). */
export function sesNotification(
  event:
    | { type: "Bounce"; workspaceId: string; bounceType?: "Permanent" | "Transient" }
    | { type: "Complaint"; workspaceId: string },
  topicArn = TEST_TOPIC_ARN,
): SnsMessage {
  const mail = {
    timestamp: new Date().toISOString(),
    messageId: `0100019a-${randomUUID()}`,
    source: "acme@mail.livery.test",
    destination: ["ada@example.com"],
    tags: { kind: ["send"], workspace: [event.workspaceId] },
  };
  const body =
    event.type === "Bounce"
      ? {
          eventType: "Bounce",
          bounce: {
            bounceType: event.bounceType ?? "Permanent",
            bounceSubType: "General",
            bouncedRecipients: [{ emailAddress: "ada@example.com" }],
            timestamp: mail.timestamp,
          },
          mail,
        }
      : {
          eventType: "Complaint",
          complaint: {
            complainedRecipients: [{ emailAddress: "ada@example.com" }],
            timestamp: mail.timestamp,
          },
          mail,
        };
  return {
    Type: "Notification",
    MessageId: randomUUID(),
    TopicArn: topicArn,
    Message: JSON.stringify(body),
    Timestamp: new Date().toISOString(),
  };
}

/** SNS's side of the API's `fetch`: serves the certificate and records subscription links. */
export function createFakeSns() {
  const confirmed: string[] = [];
  const fetchFn: typeof fetch = async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === TEST_CERT_URL) return new Response(testCertificate().certificate);
    if (new URL(url).searchParams.get("Action") === "ConfirmSubscription") {
      confirmed.push(url);
      return new Response("<ConfirmSubscriptionResponse/>");
    }
    return new Response("Not found", { status: 404 });
  };
  return { fetch: fetchFn, confirmed };
}
