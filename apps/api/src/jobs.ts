/**
 * Background jobs on pg-boss, in the same Postgres. Two halves, split by privilege:
 *
 *   installJobs()  release step, as the table owner: creates or migrates pg-boss's schema,
 *                  creates every queue (queues are tables, so this is DDL) and grants the app
 *                  role what the worker needs. migrate.ts runs it after the SQL migrations.
 *   startWorker()  the worker, as the app role: never migrates or creates. worker-jobs.ts starts
 *                  it with every handler, in worker.ts or in main.ts (LIVERY_WORKER=inline).
 *
 * To add a job: add its queue name to QUEUES, its handler to worker-jobs.ts, and enqueue it with
 * `send()`. The next deploy's release step creates the queue.
 */
import { PgBoss, type Db } from "pg-boss";
import { COMMON_PUBLISH, COMMON_REMOVE } from "./common-publish.ts";
import { APP_ROLE } from "./db/client.ts";
import { NOTIFICATION_ROUND } from "./notifications.ts";
import { SENDING_DOMAIN_CHECK } from "./sending-domain-check.ts";
import { SENT_LOG_PURGE } from "./sent-log-purge.ts";
import { STORED_FILES_REMOVE } from "./stored-files.ts";

/** Every queue the worker serves. Installed (created) on deploy. */
export const QUEUES: readonly string[] = [
  SENT_LOG_PURGE.queue,
  SENDING_DOMAIN_CHECK.queue,
  COMMON_PUBLISH.queue,
  COMMON_REMOVE.queue,
  NOTIFICATION_ROUND.queue,
  STORED_FILES_REMOVE.queue,
];

/** How a job is retried when its handler throws. */
export interface JobOptions {
  /** How many times it's tried again after the first. */
  retryLimit?: number;
  /** Seconds before the first retry; each one after waits twice as long. */
  retryDelaySeconds?: number;
}

/** Where the API sends background jobs: pg-boss in production, the process itself elsewhere. */
export interface JobQueue {
  send(queue: string, data: object, options?: JobOptions): Promise<void>;
}

function sendOptions(options: JobOptions = {}) {
  return {
    ...(options.retryLimit === undefined ? {} : { retryLimit: options.retryLimit }),
    ...(options.retryDelaySeconds === undefined
      ? {}
      : { retryDelay: options.retryDelaySeconds, retryBackoff: true }),
  };
}

/**
 * The API process's side of pg-boss: it only sends jobs, which the worker process runs. It never
 * migrates, supervises or schedules, and connects on the first send.
 */
export function jobSender(connection: JobsConnection): JobQueue & { stop(): Promise<void> } {
  let started: Promise<PgBoss> | undefined;
  const boss = () =>
    (started ??= (async () => {
      const instance = new PgBoss({
        ...connection,
        schema: SCHEMA,
        migrate: false,
        createSchema: false,
        supervise: false,
        schedule: false,
      });
      instance.on("error", (error) => console.error(error));
      await instance.start();
      return instance;
    })());
  return {
    async send(queue, data, options) {
      await (await boss()).send(queue, data, sendOptions(options));
    },
    async stop() {
      if (started) await (await started).stop({ graceful: true });
    },
  };
}

/**
 * Jobs run in this process, as soon as they're sent, retried as pg-boss would retry them but
 * without waiting: the dev API's, and Seam 1's. `idle()` resolves once every job sent so far,
 * and every job those sent, has finished.
 */
export function inlineJobs(
  /** Awaited before each retry, where pg-boss would wait: a test looks at the job meanwhile. */
  beforeRetry: () => Promise<void> = async () => undefined,
): JobQueue & {
  serve(handlers: JobHandlers): void;
  idle(): Promise<void>;
} {
  let handlers: JobHandlers = {};
  const running = new Set<Promise<void>>();
  async function run(queue: string, data: object, options: JobOptions = {}) {
    // A turn of the event loop first, as a queue would: the sender's transaction ends before.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const handle = handlers[queue];
    if (!handle) throw new Error(`No handler for the queue "${queue}"`);
    for (let attempt = 0; ; attempt += 1) {
      try {
        await handle(data);
        return;
      } catch (error) {
        if (attempt >= (options.retryLimit ?? 0)) {
          console.error(JSON.stringify({ job: queue, failed: String(error) }));
          return;
        }
        await beforeRetry();
      }
    }
  }
  return {
    serve(given) {
      handlers = given;
    },
    async send(queue, data, options) {
      const job = run(queue, data, options).finally(() => running.delete(job));
      running.add(job);
    },
    async idle() {
      while (running.size > 0) await Promise.all(running);
    },
  };
}

const SCHEMA = "pgboss";

export type JobsConnection =
  | { connectionString: string }
  /** For tests: an in-process database (pg-boss's `fromPglite` adapter). */
  | { db: Db; backend: "pglite" };

export type JobHandlers = Record<string, (data: unknown) => Promise<void>>;

export interface Worker extends JobQueue {
  /** Stops taking jobs and waits for running ones to finish. */
  stop(): Promise<void>;
}

export async function installJobs(
  connection: JobsConnection,
  queues: readonly string[] = QUEUES,
): Promise<void> {
  const boss = new PgBoss({
    ...connection,
    schema: SCHEMA,
    migrate: true,
    createSchema: true,
    supervise: false,
    schedule: false,
  });
  await boss.start();
  try {
    for (const queue of queues) await boss.createQueue(queue);
    const db = boss.getDb();
    // A host that manages privileges itself (Fly Managed Postgres) already gives the app role
    // every schema, table and sequence through pg_read_all_data and pg_write_all_data, functions
    // through PUBLIC, and refuses any GRANT naming its users: there is nothing to grant.
    const { rows } = await db.executeSql(
      `SELECT pg_has_role($1, 'pg_read_all_data', 'USAGE')
          AND pg_has_role($1, 'pg_write_all_data', 'USAGE') AS granted`,
      [APP_ROLE],
    );
    if ((rows[0] as { granted: boolean } | undefined)?.granted) return;
    for (const statement of [
      `GRANT USAGE ON SCHEMA ${SCHEMA} TO ${APP_ROLE}`,
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${SCHEMA} TO ${APP_ROLE}`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${SCHEMA} TO ${APP_ROLE}`,
      `GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ${SCHEMA} TO ${APP_ROLE}`,
    ]) {
      await db.executeSql(statement);
    }
  } finally {
    await boss.stop({ graceful: false });
  }
}

/**
 * Starts serving `handlers`, and puts each queue in `schedules` on its cron (UTC): pg-boss sends
 * its job then, once across every worker.
 */
export async function startWorker(
  connection: JobsConnection,
  handlers: JobHandlers,
  schedules: Readonly<Record<string, string>> = {},
): Promise<Worker> {
  const boss = new PgBoss({
    ...connection,
    schema: SCHEMA,
    migrate: false,
    createSchema: false,
    // Only the owner may REINDEX, and the bloat check reads pg_statistic, which Postgres hides
    // from the app role (and Fly Managed Postgres from anyone with pg_read_all_data).
    reindex: false,
  });
  boss.on("error", (error) => console.error(error));
  await boss.start();
  for (const [queue, handle] of Object.entries(handlers)) {
    await boss.work(queue, async (jobs) => {
      for (const job of jobs) await handle(job.data);
    });
  }
  for (const [queue, cron] of Object.entries(schedules)) await boss.schedule(queue, cron);
  return {
    async send(queue, data, options) {
      await boss.send(queue, data, sendOptions(options));
    },
    stop: () => boss.stop({ graceful: true }),
  };
}
