/**
 * Every job the worker runs, and its schedule: registered here once, whether the worker is its
 * own process (worker.ts, Fly's `worker` group) or runs inside the API's (main.ts with
 * LIVERY_WORKER=inline, production's one machine, docs/adr/0113).
 */
import type { Mailer } from "./auth/better-auth.ts";
import { jobHandlers } from "./common-publish.ts";
import { startWorker, type JobHandlers, type JobsConnection, type Worker } from "./jobs.ts";
import type { SendingIdentities } from "./mail/ses-identities.ts";
import { NOTIFICATION_ROUND, notificationRound } from "./notifications.ts";
import type { PublishDeps } from "./publish.ts";
import { SENDING_DOMAIN_CHECK, sendingDomainCheck } from "./sending-domain-check.ts";
import { SENT_LOG_PURGE, sentLogPurge } from "./sent-log-purge.ts";
import type { StoredFilesDeps } from "./stored-files.ts";

export type WorkerDeps = PublishDeps &
  StoredFilesDeps & {
    /** Livery's own mail: the notifications that waited out their 10 minutes (docs/adr/0065). */
    mailer: Mailer;
    /** Livery's SES identities for own domains; none where built-in sending is off (ADR 0059). */
    identities: SendingIdentities | undefined;
  };

/**
 * Starts serving one handler per queue in QUEUES (jobs.ts) on `connection`, a session (pg-boss
 * holds a LISTEN connection and advisory locks), and puts the cron jobs on their schedules. A
 * person's publish still compiles in-request; the fan-out of a common Template's revision
 * publishes here (docs/adr/0060), signing and storing bundles as the API does. The jobs' own
 * queries go through `deps.db`. `stop()` waits for running jobs.
 */
export function startWorkerJobs(connection: JobsConnection, deps: WorkerDeps): Promise<Worker> {
  const purge = sentLogPurge(deps.db);
  const checkDomains = sendingDomainCheck(deps.db, deps.identities);
  const notify = notificationRound(deps.db, deps.mailer);
  const handlers: JobHandlers = {
    [SENT_LOG_PURGE.queue]: async () => void (await purge()),
    [SENDING_DOMAIN_CHECK.queue]: async () => void (await checkDomains()),
    [NOTIFICATION_ROUND.queue]: async () => void (await notify()),
    ...jobHandlers(deps),
  };
  return startWorker(connection, handlers, {
    [SENT_LOG_PURGE.queue]: SENT_LOG_PURGE.cron,
    [SENDING_DOMAIN_CHECK.queue]: SENDING_DOMAIN_CHECK.cron,
    [NOTIFICATION_ROUND.queue]: NOTIFICATION_ROUND.cron,
  });
}
