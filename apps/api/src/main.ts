/**
 * Serves the API.
 *
 *   DATABASE_URL set   → Postgres, connecting as the app role (run `pnpm db:migrate` first).
 *                        LIVERY_AUTH_SECRET (32+ random characters) is required.
 *   DATABASE_URL unset → an in-memory PGlite with a dev person, Workspace and keys, printed.
 *                        The dev person's password is `livery-dev` (LIVERY_DEV_PASSWORD
 *                        overrides it), the same on every start.
 *                        Refused with NODE_ENV=production (fly.toml sets it).
 *
 * LIVERY_EDITOR_DIR names the built editor (apps/editor/dist) to serve on this origin; the
 * Dockerfile sets it (docs/adr/0029). Unset, only the API is served: in development Vite serves
 * the editor. LIVERY_EDITOR_SENTRY_DSN and LIVERY_POSTHOG_KEY (LIVERY_POSTHOG_HOST) go into its
 * pages, so it reports errors and product events (editor-telemetry.ts, docs/adr/0112).
 *
 * LIVERY_BASE_URL is the API's public origin (default http://localhost:<PORT>), where sign-in is
 * always allowed, and LIVERY_EDITOR_ORIGINS a comma-separated list of other origins allowed to
 * call sign-in (in development, the editor's Vite server at http://localhost:5173 by default).
 *
 * LIVERY_EDITOR_URL is where invitation emails link to (default: the first editor origin, else
 * LIVERY_BASE_URL, where the API serves the editor).
 *
 * Continue with Google and Continue with GitHub (docs/adr/0115) are each on when their OAuth
 * app's ID and secret are set (startup.ts, `signInProvidersFromEnv`); one without the other
 * refuses to start. Their callbacks are <LIVERY_BASE_URL>/v1/auth/callback/google and /github.
 * Mail (magic links, invitations, test-address confirmations, notifications) and test sends
 * (mail/from-env.ts reads the SES settings):
 *
 *   LIVERY_SES_REGION set   → sent through SES v2 with AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY
 *                             (and AWS_SESSION_TOKEN), optionally LIVERY_SES_CONFIGURATION_SET.
 *                             From LIVERY_MAIL_FROM and LIVERY_TEST_SEND_FROM, both on
 *                             liverymail.com subdomains verified in SES.
 *   unset, NODE_ENV=production → refused, so sign-in links never land in logs.
 *   unset otherwise         → printed to stdout and kept in memory; with the in-memory database
 *                             `GET /dev/outbox` lists them (dev.ts, devRequestHandler).
 * With DATABASE_URL set, bundles go to Cloudflare R2 (LIVERY_R2_*, all required) and uploaded
 * images to a public R2 bucket (LIVERY_R2_IMAGES_BUCKET, LIVERY_IMAGES_URL); the dev API keeps
 * both in memory and serves images at <LIVERY_BASE_URL>/images. Sentry starts from instrument.ts when SENTRY_DSN is set.
 * docs/runbook.md lists every production variable.
 *
 * `POST /v1/send` (docs/adr/0051): LIVERY_SECRETS_KEY encrypts Provider connections' secrets
 * (unset with Postgres: connections are refused; the dev API makes a throwaway key). Built-in
 * sending (docs/adr/0059) is off with Postgres until LIVERY_BUILTIN_SENDING=on switches Livery's
 * SES account on (builtin-sending-env.ts lists what that needs), and goes to the dev outbox
 * otherwise, never to a real inbox; own domains are in-memory SES identities there
 * (`POST /dev/sending-domains/verify?domain=` verifies one).
 *
 * Background jobs (a common email's fan-out, the Sent log purge, sending-domain checks,
 * notification rounds) go to pg-boss:
 *
 *   LIVERY_WORKER unset or `separate` → the API only sends them; worker.ts runs them.
 *   LIVERY_WORKER=inline              → this process runs them too (worker-jobs.ts, the same jobs
 *                                       and schedules as worker.ts), pg-boss on
 *                                       DATABASE_DIRECT_URL; production's one machine
 *                                       (docs/adr/0113). Refused without DATABASE_URL and
 *                                       DATABASE_DIRECT_URL. On SIGINT/SIGTERM it finishes
 *                                       running jobs after in-flight requests.
 *
 * Preview screenshots (the MCP preview tool's `screenshot`) launch headless Chromium through
 * Playwright on first use. Without a browser installed the API still runs, and previews say
 * `screenshot_unavailable`. LIVERY_SCREENSHOTS=off turns them off.
 *
 * The publish checks fetch the links designs show, from public addresses only (docs/adr/0058).
 * LIVERY_LINK_CHECKS=off turns that off, as the editor's e2e suite does to stay offline.
 *
 *   LIVERY_SIGNING_KEY set   → bundles are signed with it (a private JWK; `pnpm --filter
 *                              @livery/api signing-key` makes one).
 *   LIVERY_SIGNING_KEY unset → dev only: a throwaway key, its public half printed for the SDK's
 *                              `publicKeys` option. Refused with DATABASE_URL set.
 */
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { builtinSendingFromEnv, sesBuiltinSending } from "./builtin-sending-env.ts";
import type { Mailer } from "./auth/better-auth.ts";
import { openPostgresDatabase } from "./db/client.ts";
import { jobSender, QUEUES, type JobQueue } from "./jobs.ts";
import { devRequestHandler, startDevApi } from "./dev.ts";
import { createMemoryOutbox, mailerFrom, noMailSender, type MailSender } from "./mail/mail.ts";
import { liveryMailFromEnv } from "./mail/from-env.ts";
import { createLinkChecker } from "./link-checks.ts";
import { playwrightScreenshots } from "./screenshots.ts";
import { secretsFromEnv } from "./secrets.ts";
import { createBundleSigner, generateSigningKey, signerFromEnv } from "./signing.ts";
import { bundleStoreFromEnv, imageStoreFromEnv } from "./storage/from-env.ts";
import {
  editorDirFromEnv,
  fromEnvOrRefuse,
  serveModeFromEnv,
  signInProvidersFromEnv,
  workerModeFromEnv,
} from "./startup.ts";
import { editorTelemetryFromEnv } from "./editor-telemetry.ts";
import { startWorkerJobs } from "./worker-jobs.ts";

const port = Number(process.env.PORT ?? 8787);
const mode = fromEnvOrRefuse(() => serveModeFromEnv(process.env));
const workerMode = fromEnvOrRefuse(() => workerModeFromEnv(process.env));
const editorDir = fromEnvOrRefuse(() => editorDirFromEnv(process.env));
const editorTelemetry = fromEnvOrRefuse(() => editorTelemetryFromEnv(process.env));
const signInProviders = fromEnvOrRefuse(() => signInProvidersFromEnv(process.env));
const signer = mode.signingKey
  ? signerFromEnv(mode.signingKey)
  : createBundleSigner(generateSigningKey("dev"));

const baseUrl = process.env.LIVERY_BASE_URL ?? `http://localhost:${port}`;

// Livery's own mail (sign-in links, invitations, test-address confirmations) and test sends.
const { sender: ses, from: mailFrom } = fromEnvOrRefuse(() => liveryMailFromEnv(process.env));
const testSendFrom = process.env.LIVERY_TEST_SEND_FROM ?? "Livery test <test@test.liverymail.com>";
/** Development: every email lands here and on stdout, and `GET /dev/outbox` lists them. */
const devOutbox = createMemoryOutbox({
  onSend: ({ from, to, subject, text }) =>
    console.log(JSON.stringify({ mail: { from, to, subject, text } })),
});
// Production without SES refuses to send, so sign-in links never land in logs.
const sender: MailSender =
  ses ?? (process.env.NODE_ENV === "production" ? noMailSender : devOutbox);
const mailer: Mailer = mailerFrom(sender, mailFrom);
const testSends = { sender, from: testSendFrom };
const trustedOrigins =
  process.env.LIVERY_EDITOR_ORIGINS?.split(",").filter(Boolean) ??
  (mode.database === "postgres" ? [] : ["http://localhost:5173"]);
const editorUrl = process.env.LIVERY_EDITOR_URL ?? trustedOrigins[0] ?? baseUrl;

const screenshots = process.env.LIVERY_SCREENSHOTS === "off" ? undefined : playwrightScreenshots();
const links = process.env.LIVERY_LINK_CHECKS === "off" ? undefined : createLinkChecker();

let handle: (request: Request) => Response | Promise<Response>;
let close: () => Promise<void>;
if (mode.database === "postgres") {
  const { bundles, images } = fromEnvOrRefuse(() => ({
    bundles: bundleStoreFromEnv(process.env, { production: true }),
    images: imageStoreFromEnv(process.env, { production: true, apiBaseUrl: baseUrl }),
  }));
  const builtinConfig = fromEnvOrRefuse(() =>
    builtinSendingFromEnv(process.env, { production: true }),
  );
  const builtinSes = builtinConfig.mode === "ses" ? sesBuiltinSending(builtinConfig) : undefined;
  const db = openPostgresDatabase(mode.databaseUrl);
  // Background jobs go to pg-boss. By default the worker process (worker.ts) runs them; with
  // LIVERY_WORKER=inline this process runs the same jobs (worker-jobs.ts) and sends through them.
  let jobs: JobQueue & { stop(): Promise<void> };
  if (workerMode.worker === "inline") {
    jobs = await startWorkerJobs(
      { connectionString: workerMode.connectionString },
      { db, bundles, images, signer, mailer, identities: builtinSes?.identities },
    );
    console.log(JSON.stringify({ worker: "started", inline: true, queues: QUEUES }));
  } else {
    jobs = jobSender({ connectionString: mode.databaseUrl });
  }
  const app = createApp({
    db,
    jobs,
    bundles,
    images,
    signer,
    auth: { secret: mode.authSecret, baseUrl, editorUrl, mailer, trustedOrigins, signInProviders },
    testSends,
    sending: {
      // Built-in sending waits for the founder to switch Livery's SES account on
      // (LIVERY_BUILTIN_SENDING=on): until then it refuses (503 `sending_unavailable`) rather than
      // send real email, and own domains can't be set up.
      builtin: builtinSes?.sender ?? noMailSender,
      builtinOff: builtinSes === undefined,
      identities: builtinSes?.identities,
      notifications: builtinSes?.notifications,
      builtinDomain: process.env.LIVERY_BUILTIN_DOMAIN ?? "mail.liverymail.com",
      secrets: fromEnvOrRefuse(() => secretsFromEnv(process.env, { production: true })),
    },
    screenshots,
    links,
    editorDir,
    editorTelemetry,
  });
  handle = app.fetch;
  close = async () => {
    await jobs.stop();
    await db.close();
  };
} else {
  const devApi = await startDevApi({
    baseUrl,
    password: process.env.LIVERY_DEV_PASSWORD,
    mailer,
    testSender: sender,
    // Never a real inbox in development, even with SES configured.
    builtinSender: devOutbox,
    signer,
    secret: mode.authSecret,
    trustedOrigins,
    editorUrl,
    signInProviders,
    screenshots,
    links,
    editorDir,
    editorTelemetry,
    // Two ready Workspaces with published emails, so the editor has something to show.
    examples: true,
  });
  close = () => devApi.close();
  console.log(
    JSON.stringify({ dev: devApi.dev, examples: devApi.examples, publicKeys: signer.publicKeys }),
  );
  // The in-memory database's mail, for people and the editor's smoke tests (`GET /dev/outbox`).
  // Never with Postgres.
  handle = devRequestHandler(devApi, devOutbox);
}

const server = serve({ fetch: handle, port }, (info) => {
  console.log(JSON.stringify({ listening: `http://localhost:${info.port}` }));
});

// Fly stops machines with SIGINT (fly.toml kill_signal) on deploy: finish in-flight requests,
// then (`close`) the running jobs of an inline worker, then close the database.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(
      () =>
        void Promise.allSettled([close(), screenshots?.close?.()]).finally(() => process.exit(0)),
    );
  });
}
