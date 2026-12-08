/**
 * The worker inside the API's process (LIVERY_WORKER=inline, docs/adr/0113): main.ts starts the
 * worker's jobs with `startWorkerJobs`, as worker.ts does, and hands the worker to the app as its
 * job queue. Here a Seam 1 API sends to that worker through pg-boss on its own PGlite (the
 * release step installs the queues as the owner; the worker runs as the app role), and its jobs
 * run on the API's database, so a common email's publish goes live with no worker process.
 */
import { PGlite } from "@electric-sql/pglite";
import type { CommonTemplateWithDraft, CommonTemplateWorkspace } from "@livery/contract";
import { fromPglite } from "pg-boss";
import { afterEach, beforeEach, expect, test } from "vitest";
import { APP_ROLE } from "../src/db/client.ts";
import { installJobs, type JobsConnection, type Worker } from "../src/jobs.ts";
import { createMemoryBundleStore, type BundleStore } from "../src/storage/bundle-store.ts";
import { startWorkerJobs } from "../src/worker-jobs.ts";
import { createTestApi, type Person, type TestApi } from "./harness.ts";

let queue: PGlite;
let connection: JobsConnection;
let api: TestApi | undefined;

beforeEach(async () => {
  queue = await PGlite.create();
  await queue.exec(`CREATE ROLE ${APP_ROLE} NOLOGIN`);
  connection = { db: fromPglite(queue), backend: "pglite" };
  await installJobs(connection);
  await queue.exec(`SET ROLE ${APP_ROLE}`);
});
afterEach(async () => {
  await api?.close();
  api = undefined;
  await queue.close();
});

async function json(response: Promise<Response>, status: number): Promise<unknown> {
  const settled = await response;
  const text = await settled.text();
  expect({ status: settled.status, body: text }).toMatchObject({ status });
  return JSON.parse(text) as unknown;
}

/** An Account with two Workspaces, and a common email from the Welcome Starter, not published. */
async function commonEmail(own: TestApi) {
  const workspace = await own.createWorkspace("Maple Court");
  const admin = workspace.owner.in("");
  const base = `/v1/accounts/${workspace.accountId}/common-templates`;
  const made = (await json(
    admin.post(base, { name: "Booking confirmed", starter: "welcome" }),
    201,
  )) as CommonTemplateWithDraft;
  return { admin, base, made };
}

async function states(admin: Person, base: string, id: string): Promise<string[]> {
  const { workspaces } = (await json(admin.get(`${base}/${id}/workspaces`), 200)) as {
    workspaces: CommonTemplateWorkspace[];
  };
  return workspaces.map((w) => w.state);
}

/** Polls until `ready` holds: pg-boss picks a job up within a couple of seconds. */
async function eventually(ready: () => Promise<boolean>, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await ready())) {
    if (Date.now() > deadline) throw new Error("Timed out");
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

test("a common email's publish goes live in every Workspace with no worker process", async () => {
  api = await createTestApi({ worker: (deps) => startWorkerJobs(connection, deps) });
  const { admin, base, made } = await commonEmail(api);

  expect(await json(admin.post(`${base}/${made.id}/publish`), 201)).toEqual({
    revision: 1,
    queued: 2,
    taken: [],
  });

  await eventually(async () =>
    (await states(admin, base, made.id)).every((state) => state === "using"),
  );
  const { rows } = await queue.query<{ name: string }>(
    "SELECT DISTINCT name FROM pgboss.job WHERE state = 'completed' ORDER BY name",
  );
  expect(rows).toEqual([{ name: "common-template-publish" }]);
}, 30_000);

test("the API's process schedules the worker's daily, five-minute and every-minute jobs", async () => {
  api = await createTestApi({ worker: (deps) => startWorkerJobs(connection, deps) });

  const { rows } = await queue.query<{ name: string; cron: string }>(
    "SELECT name, cron FROM pgboss.schedule ORDER BY name",
  );
  expect(rows).toEqual([
    { name: "notification-round", cron: "* * * * *" },
    { name: "sending-domain-check", cron: "*/5 * * * *" },
    { name: "sent-log-purge", cron: "17 3 * * *" },
  ]);
});

test("stopping it waits for a running fan-out to finish, as a deploy's SIGINT does", async () => {
  const memory = createMemoryBundleStore();
  const events: string[] = [];
  let started!: () => void;
  const putStarted = new Promise<void>((resolve) => (started = resolve));
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let held = false;
  const slow: BundleStore = {
    ...memory,
    async put(workspaceId, sha256, body) {
      // The first upload the fan-out makes waits until the test lets it go.
      if (!held) {
        held = true;
        started();
        await released;
        events.push("upload finished");
      }
      return memory.put(workspaceId, sha256, body);
    },
  };
  let worker!: Worker;
  api = await createTestApi({
    bundles: slow,
    worker: async (deps) => (worker = await startWorkerJobs(connection, deps)),
  });
  const { admin, base, made } = await commonEmail(api);
  await json(admin.post(`${base}/${made.id}/publish`), 201);
  await putStarted;

  const stopped = worker.stop().then(() => events.push("worker stopped"));
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(events).toEqual([]);
  release();
  await stopped;

  expect(events).toEqual(["upload finished", "worker stopped"]);
}, 30_000);
