/**
 * The pg-boss worker against PGlite: the release step installs pg-boss's schema and queues as
 * the owner, and the worker then runs as the app role, which only gets what the grants give it.
 */
import { PGlite } from "@electric-sql/pglite";
import { fromPglite } from "pg-boss";
import { afterEach, beforeEach, expect, test } from "vitest";
import { APP_ROLE } from "../src/db/client.ts";
import { COMMON_PUBLISH, sendDeliveries } from "../src/common-publish.ts";
import { installJobs, jobSender, QUEUES, startWorker, type JobsConnection } from "../src/jobs.ts";
import { NOTIFICATION_ROUND } from "../src/notifications.ts";
import { SENDING_DOMAIN_CHECK } from "../src/sending-domain-check.ts";
import { SENT_LOG_PURGE } from "../src/sent-log-purge.ts";
import { createMemoryBundleStore } from "../src/storage/bundle-store.ts";
import { createMemoryImageStore } from "../src/storage/image-store.ts";
import {
  sendStoredFilesRemoval,
  STORED_FILES_REMOVE,
  storedFilesRemove,
} from "../src/stored-files.ts";

let pglite: PGlite;
let connection: JobsConnection;

beforeEach(async () => {
  pglite = await PGlite.create();
  await pglite.exec(`CREATE ROLE ${APP_ROLE} NOLOGIN`);
  connection = { db: fromPglite(pglite), backend: "pglite" };
});
afterEach(() => pglite.close());

test("after the release step installs the queues, the worker runs a job as the app role", async () => {
  await installJobs(connection, ["test.echo"]);
  await pglite.exec(`SET ROLE ${APP_ROLE}`);

  let received!: (data: unknown) => void;
  const done = new Promise((resolve) => (received = resolve));
  const worker = await startWorker(connection, {
    "test.echo": async (data) => received(data),
  });
  await worker.send("test.echo", { hello: "world" });

  expect(await done).toEqual({ hello: "world" });
  await worker.stop();
});

test("the worker puts the Sent log purge on its daily schedule", async () => {
  await installJobs(connection);
  await pglite.exec(`SET ROLE ${APP_ROLE}`);

  const worker = await startWorker(
    connection,
    { [SENT_LOG_PURGE.queue]: async () => {} },
    { [SENT_LOG_PURGE.queue]: SENT_LOG_PURGE.cron },
  );
  const { rows } = await pglite.query<{ name: string; cron: string }>(
    "SELECT name, cron FROM pgboss.schedule",
  );
  await worker.stop();

  expect(QUEUES).toContain(SENT_LOG_PURGE.queue);
  expect(rows).toEqual([{ name: "sent-log-purge", cron: "17 3 * * *" }]);
});

test("the API sends a common Template's fan-out to an installed queue, retried with backoff", async () => {
  await installJobs(connection);
  await pglite.exec(`SET ROLE ${APP_ROLE}`);

  const sender = jobSender(connection);
  await sendDeliveries(sender, [{ commonTemplateId: "c-1", workspaceId: "w-1" }]);
  const { rows } = await pglite.query<{ data: unknown; retry_limit: number; retry_delay: number }>(
    `SELECT data, retry_limit, retry_delay FROM pgboss.job WHERE name = '${COMMON_PUBLISH.queue}'`,
  );
  await sender.stop();

  expect(QUEUES).toContain(COMMON_PUBLISH.queue);
  expect(rows).toEqual([
    { data: { commonTemplateId: "c-1", workspaceId: "w-1" }, retry_limit: 3, retry_delay: 30 },
  ]);
});

test("the worker checks waiting Sending domains every 5 minutes", async () => {
  await installJobs(connection);
  await pglite.exec(`SET ROLE ${APP_ROLE}`);

  const worker = await startWorker(
    connection,
    { [SENDING_DOMAIN_CHECK.queue]: async () => {} },
    { [SENDING_DOMAIN_CHECK.queue]: SENDING_DOMAIN_CHECK.cron },
  );
  const { rows } = await pglite.query<{ name: string; cron: string }>(
    "SELECT name, cron FROM pgboss.schedule",
  );
  await worker.stop();

  expect(QUEUES).toContain(SENDING_DOMAIN_CHECK.queue);
  expect(rows).toEqual([{ name: "sending-domain-check", cron: "*/5 * * * *" }]);
});

test("the worker sends the notifications that waited, every minute", async () => {
  await installJobs(connection);
  await pglite.exec(`SET ROLE ${APP_ROLE}`);

  const worker = await startWorker(
    connection,
    { [NOTIFICATION_ROUND.queue]: async () => {} },
    { [NOTIFICATION_ROUND.queue]: NOTIFICATION_ROUND.cron },
  );
  const { rows } = await pglite.query<{ name: string; cron: string }>(
    "SELECT name, cron FROM pgboss.schedule",
  );
  await worker.stop();

  expect(QUEUES).toContain(NOTIFICATION_ROUND.queue);
  expect(rows).toEqual([{ name: "notification-round", cron: "* * * * *" }]);
});

test("the worker removes a deleted Account's stored files, from the queue the release step installed", async () => {
  await installJobs(connection);
  await pglite.exec(`SET ROLE ${APP_ROLE}`);
  const owner = "6f9619ff-8b86-4011-b42d-00c04fc964ff";
  const bundles = createMemoryBundleStore();
  const images = createMemoryImageStore("https://images.livery.test");
  await bundles.put(owner, "a".repeat(64), "{}");
  await images.put(`${owner}/logo.png`, new Uint8Array([1]), "image/png");

  const remove = storedFilesRemove({ bundles, images });
  let ran!: () => void;
  const done = new Promise<void>((resolve) => (ran = resolve));
  const worker = await startWorker(connection, {
    [STORED_FILES_REMOVE.queue]: async (data) => {
      await remove(data);
      ran();
    },
  });
  await sendStoredFilesRemoval(worker, [owner]);
  await done;
  await worker.stop();

  expect(QUEUES).toContain(STORED_FILES_REMOVE.queue);
  expect(await bundles.get(owner, "a".repeat(64))).toBeUndefined();
  expect(await images.read(`${owner}/logo.png`)).toBeUndefined();
});
