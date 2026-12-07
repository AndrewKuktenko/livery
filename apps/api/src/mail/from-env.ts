/**
 * Livery's own mail (sign-in links, invitations, test sends, notifications) from the environment,
 * for main.ts and the worker (which sends the notifications that waited, docs/adr/0065):
 *
 *   LIVERY_SES_REGION        → SES, with AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY (and
 *                              AWS_SESSION_TOKEN), through LIVERY_SES_CONFIGURATION_SET if set.
 *   unset                    → no transport: the caller picks the dev outbox, or (production)
 *                              `noMailSender`, so nothing lands in logs.
 *   LIVERY_MAIL_FROM         → the From of Livery's own mail.
 *
 * Throws naming what's missing.
 */
import type { Env } from "../startup.ts";
import type { MailSender } from "./mail.ts";
import { sesSender } from "./ses.ts";

export const DEFAULT_MAIL_FROM = "Livery <no-reply@mail.liverymail.com>";

export function liveryMailFromEnv(env: Env): { sender: MailSender | undefined; from: string } {
  const from = env.LIVERY_MAIL_FROM ?? DEFAULT_MAIL_FROM;
  const region = env.LIVERY_SES_REGION;
  if (!region) return { sender: undefined, from };
  const accessKeyId = env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = env.AWS_SECRET_ACCESS_KEY;
  if (!accessKeyId || !secretAccessKey) {
    throw new Error("LIVERY_SES_REGION needs AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY");
  }
  return {
    sender: sesSender({
      region,
      credentials: { accessKeyId, secretAccessKey, sessionToken: env.AWS_SESSION_TOKEN },
      configurationSet: env.LIVERY_SES_CONFIGURATION_SET,
    }),
    from,
  };
}
