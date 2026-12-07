# Production starts as one machine, with the worker inside the API

Production was planned as two always-on 1 GB API machines, a 512 MB pg-boss worker, a Render server machine and Fly Managed Postgres, about $57 a month (research/STACK.md). For the first pilot the founder decided on 2026-11-15 to run it as cheaply as it can be while staying always on: one Fly machine (shared-cpu-1x, 512 MB, about $3.69 a month, under Fly's $5 waiver) and a Neon production project on the Launch plan (about $19 a month, always awake because SDKs poll every minute).

**The worker's jobs run inside the API's process.** `LIVERY_WORKER=inline` (`workerModeFromEnv`, `apps/api/src/startup.ts`) makes `main.ts` start the same jobs and schedules `worker.ts` starts: a common email's fan-out and removals (ADR 0060, 0085), the Sent log purge (ADR 0052), the sending-domain check (ADR 0059) and the notification round (ADR 0065). Both call `startWorkerJobs` (`apps/api/src/worker-jobs.ts`), the one place the handlers are registered, and the API then sends its jobs through that worker instead of a send-only `jobSender`. pg-boss connects to `DATABASE_DIRECT_URL`, a session, for its LISTEN connection and advisory locks, as `worker.ts` does; the jobs' queries go through the API's own `DATABASE_URL` pool. Inline refuses to start without `DATABASE_DIRECT_URL`, or without `DATABASE_URL` (the in-memory dev API already runs its jobs in process). On SIGINT or SIGTERM the API finishes its in-flight requests, then its running jobs, then closes the database. Unset, or `separate`, the API only sends jobs as before, so staging, tests and self-hosting are unchanged.

**`fly.toml` keeps every group.** The `worker` and `render` process groups stay defined, scaled to 0; `LIVERY_WORKER = "inline"` is in `[env]`; the one `app` machine is 512 MB, `auto_stop_machines = "off"` and `min_machines_running = 1`. Deploys name their groups (`fly deploy --process-groups app`), because a plain deploy creates a machine for every group that has none (staging hit this, docs/runbook.md "Staging").

## When to move to separate machines

Take the step up (docs/runbook.md, "Cost") when any of these happens:

- A paying Account depends on Livery being up through a deploy or a crash: one machine means a short gap on every deploy and nothing serving while it restarts. Two `app` machines fix that.
- A common email's fan-out, or anything else the worker runs, makes the API slow: jobs and requests share one CPU and 512 MB. The worker moves out by removing `LIVERY_WORKER` and scaling `worker=1`; nothing else changes.
- The machine runs short of memory (Fly's OOM kills in `fly logs`), or preview screenshots are turned on (they need 2 GB, runbook step 11).
- The hosted Render server takes real traffic: scale `render=1`.
- Neon's bill passes what Fly Managed Postgres Basic would cost ($38), or the database needs Fly's private network.

## Considered options

- **The planned launch setup (about $57 a month)**: more than a pilot with a handful of Workspaces needs, and it stays one command away.
- **One machine with the worker as a second process** (a process manager in the image): two Node processes need more than 512 MB, and the image would need a supervisor. One process shares the pool, the signer and the stores.
- **One machine that stops when idle, as staging does**: every SDK polls every minute, so it would never stop, and a stopped machine runs no crons.
- **No worker at all** (run the fan-out in the Admin's request): ADR 0060 rejected it; the crons would still need a home.

## Consequences

- A deploy restarts the only machine: SDK polls in the gap fail and are retried on their next poll, and jobs sent meanwhile wait in Postgres until it's back.
- A heavy fan-out shares the API's CPU. pg-boss runs each queue's jobs one batch at a time, so it can't take the whole machine, but requests can slow while it runs.
- Turning on both the inline worker and the `worker` group is harmless (pg-boss gives each job to one worker and schedules each cron once), but pays for a machine that does nothing.
