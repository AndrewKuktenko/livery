/**
 * The Sent log keeps recipients for 30 days (docs/adr/0052): once a day the worker clears the
 * recipient, subject, HTML and error message of every row older than that, in every Workspace,
 * and keeps the rest (what was sent, when, and how it went) for counts.
 */
import { purgeSentEmails, type Database } from "./db/client.ts";

/** The worker's queue, and when pg-boss schedules it (every day, 03:17 UTC). */
export const SENT_LOG_PURGE = { queue: "sent-log-purge", cron: "17 3 * * *" } as const;

/** The job's handler: clears what's older than 30 days and logs how many rows. */
export function sentLogPurge(db: Database): () => Promise<{ purged: number }> {
  return async () => {
    const purged = await purgeSentEmails(db);
    console.log(JSON.stringify({ job: SENT_LOG_PURGE.queue, purged }));
    return { purged };
  };
}
