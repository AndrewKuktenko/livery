/**
 * Whether built-in sending reaches real inboxes (docs/adr/0059), chosen from the environment by
 * `main.ts` and the worker. It's off with Postgres until the founder switches it on:
 *
 *   LIVERY_BUILTIN_SENDING=on  → Livery's SES account sends, from LIVERY_SES_REGION with
 *                                AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY (and
 *                                AWS_SESSION_TOKEN), through the configuration set
 *                                LIVERY_BUILTIN_CONFIGURATION_SET, which publishes bounces and
 *                                complaints to the SNS topic LIVERY_SES_NOTIFICATIONS_TOPIC. All
 *                                are required: without its bounces, nothing would pause abuse.
 *   unset, with Postgres       → off: `POST /v1/send` answers 503 `sending_unavailable` for
 *                                built-in sending, and own domains can't be set up.
 *   the in-memory dev API      → the dev outbox and in-memory SES identities, whatever is set:
 *                                development never reaches a real inbox or AWS.
 */
import { sesSender, type AwsCredentials } from "./mail/ses.ts";
import { sesIdentities, type SendingIdentities } from "./mail/ses-identities.ts";
import type { MailSender } from "./mail/mail.ts";

type Env = Record<string, string | undefined>;

export type BuiltinSendingConfig =
  | { mode: "off" }
  | { mode: "development" }
  | {
      mode: "ses";
      region: string;
      credentials: AwsCredentials;
      configurationSet: string;
      topicArn: string;
    };

export function builtinSendingFromEnv(
  env: Env,
  { production }: { production: boolean },
): BuiltinSendingConfig {
  if (!production) return { mode: "development" };
  const value = env.LIVERY_BUILTIN_SENDING;
  if (value === undefined || value === "" || value === "off") return { mode: "off" };
  if (value !== "on") throw new Error("LIVERY_BUILTIN_SENDING is on or off");
  const required = [
    "LIVERY_SES_REGION",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "LIVERY_BUILTIN_CONFIGURATION_SET",
    "LIVERY_SES_NOTIFICATIONS_TOPIC",
  ] as const;
  const missing = required.filter((name) => !env[name]);
  if (missing.length) {
    throw new Error(`LIVERY_BUILTIN_SENDING=on needs ${missing.join(", ")}`);
  }
  return {
    mode: "ses",
    region: env.LIVERY_SES_REGION!,
    credentials: {
      accessKeyId: env.AWS_ACCESS_KEY_ID!,
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY!,
      sessionToken: env.AWS_SESSION_TOKEN,
    },
    configurationSet: env.LIVERY_BUILTIN_CONFIGURATION_SET!,
    topicArn: env.LIVERY_SES_NOTIFICATIONS_TOPIC!,
  };
}

/** Livery's SES as built-in sending's sender, own domains' identities and notifications topic. */
export function sesBuiltinSending(
  config: Extract<BuiltinSendingConfig, { mode: "ses" }>,
  fetchFn?: typeof fetch,
): {
  sender: MailSender;
  identities: SendingIdentities;
  notifications: { topicArn: string; fetch?: typeof fetch };
} {
  const aws = { region: config.region, credentials: config.credentials, fetch: fetchFn };
  return {
    sender: sesSender({ ...aws, configurationSet: config.configurationSet }),
    identities: sesIdentities(aws),
    notifications: { topicArn: config.topicArn, fetch: fetchFn },
  };
}
