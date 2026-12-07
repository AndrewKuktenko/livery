/**
 * The pg-boss worker as its own process: Fly's `worker` group (fly.toml), no HTTP service.
 * Production runs the same jobs inside the API's process instead (LIVERY_WORKER=inline, main.ts,
 * docs/adr/0113) and keeps this group at 0 machines; staging starts it only to test common emails.
 *
 *   node --import ./src/instrument.ts src/worker.ts
 *
 * Connects as the app role. pg-boss holds a LISTEN connection and advisory locks, which need a
 * session, so it uses DATABASE_DIRECT_URL (the app role on the direct, unpooled host) when set,
 * else DATABASE_URL; the jobs' own queries use DATABASE_URL. The release step (migrate.ts)
 * installs the queues first. The jobs and their schedules are in worker-jobs.ts.
 */
import { openPostgresDatabase } from "./db/client.ts";
import { QUEUES } from "./jobs.ts";
import { builtinSendingFromEnv, sesBuiltinSending } from "./builtin-sending-env.ts";
import { liveryMailFromEnv } from "./mail/from-env.ts";
import { mailerFrom, noMailSender } from "./mail/mail.ts";
import { signerFromEnv } from "./signing.ts";
import { fromEnvOrRefuse, refuseToStart } from "./startup.ts";
import { bundleStoreFromEnv, imageStoreFromEnv } from "./storage/from-env.ts";
import { startWorkerJobs } from "./worker-jobs.ts";

const databaseUrl = process.env.DATABASE_URL;
const connectionString = process.env.DATABASE_DIRECT_URL ?? databaseUrl;
if (!connectionString || !databaseUrl) refuseToStart("Set DATABASE_URL (and DATABASE_DIRECT_URL)");

// Own domains are checked only where built-in sending is switched on (builtin-sending-env.ts).
const builtin = fromEnvOrRefuse(() => builtinSendingFromEnv(process.env, { production: true }));

// A common Template's fan-out publishes in each Workspace (docs/adr/0060): it signs and stores
// bundles as the API does, with the same keys and stores.
const signingKey = process.env.LIVERY_SIGNING_KEY;
if (!signingKey) refuseToStart("Set LIVERY_SIGNING_KEY: the worker publishes too");
const { bundles, images } = fromEnvOrRefuse(() => ({
  bundles: bundleStoreFromEnv(process.env, { production: true }),
  images: imageStoreFromEnv(process.env, {
    production: true,
    apiBaseUrl: process.env.LIVERY_BASE_URL ?? "http://localhost:8787",
  }),
}));

// The notifications that waited out their 10 minutes (docs/adr/0065) go through Livery's own
// mail, as the API's do; without SES nothing is sent, and the round logs each refusal.
const liveryMail = fromEnvOrRefuse(() => liveryMailFromEnv(process.env));

const db = openPostgresDatabase(databaseUrl);
const worker = await startWorkerJobs(
  { connectionString },
  {
    db,
    bundles,
    images,
    signer: signerFromEnv(signingKey),
    mailer: mailerFrom(liveryMail.sender ?? noMailSender, liveryMail.from),
    identities: builtin.mode === "ses" ? sesBuiltinSending(builtin).identities : undefined,
  },
);
console.log(JSON.stringify({ worker: "started", queues: QUEUES }));

// Fly sends SIGINT (fly.toml kill_signal) and waits kill_timeout before killing the machine.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void worker
      .stop()
      .then(() => db.close())
      .finally(() => process.exit(0));
  });
}
