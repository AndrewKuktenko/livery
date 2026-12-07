/**
 * The worker's domain check (docs/adr/0059): every few minutes it asks SES about each Sending
 * domain still waiting for its DNS records, a Workspace's or an Account's (docs/adr/0078), so a
 * domain verifies even when no one has the editor open. From then on built-in sending sends from
 * the address chosen for it. SES gives up after 72 hours without the records, and the domain is
 * marked failed.
 */
import { refreshDomain } from "./builtin-sending.ts";
import { pendingSendingDomains, type Database } from "./db/client.ts";
import type { SendingIdentities } from "./mail/ses-identities.ts";

/** The worker's queue, and when pg-boss schedules it (every 5 minutes). */
export const SENDING_DOMAIN_CHECK = { queue: "sending-domain-check", cron: "*/5 * * * *" } as const;

/** The job's handler: checks every waiting domain, one at a time, and logs what it found. */
export function sendingDomainCheck(
  db: Database,
  identities: SendingIdentities | undefined,
): () => Promise<{ checked: number; verified: number; failed: number }> {
  return async () => {
    const result = { checked: 0, verified: 0, failed: 0 };
    if (!identities) return result;
    for (const scope of await pendingSendingDomains(db)) {
      try {
        const status = await refreshDomain(db, scope, identities);
        result.checked++;
        if (status === "verified") result.verified++;
        if (status === "failed") result.failed++;
      } catch (error) {
        // One domain SES can't answer about now doesn't stop the others.
        console.error(error);
      }
    }
    console.log(JSON.stringify({ job: SENDING_DOMAIN_CHECK.queue, ...result }));
    return result;
  };
}
