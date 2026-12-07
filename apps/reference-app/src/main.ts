/**
 * Runs the reference app against Mailpit:
 *
 *   pnpm --filter @livery/reference-app start   seed, publish, send all 15 emails (5 per property)
 *   pnpm --filter @livery/reference-app smoke   the same, then check each arrived in Mailpit
 *
 * Livery here is the dev API (`pnpm dev`'s in-memory PGlite and seeded keys), served over HTTP on
 * a free port, so the CLI push and the SDK's bundle polls are real HTTP requests.
 *
 *   SMTP_URL     where the SMTP adapter delivers (default smtp://localhost:1025, Mailpit)
 *   MAILPIT_URL  Mailpit's HTTP API, for --check (default http://localhost:8025)
 *
 * Output is JSON on stdout; with --check, exits 1 and lists every email that didn't arrive.
 */
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { startDevApi, type DevApi } from "@livery/api";
import { missingArrivals } from "./arrivals.ts";
import { mailpit } from "./mailpit.ts";
import { runScenario } from "./scenario.ts";

const check = process.argv.includes("--check");
const smtpUrl = process.env.SMTP_URL ?? "smtp://localhost:1025";
const inbox = mailpit(process.env.MAILPIT_URL ?? "http://localhost:8025");

if (check) await inbox.clear();

let devApi: DevApi | undefined;
const server = serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request) => devApi?.app.fetch(request) ?? new Response("Starting", { status: 503 }),
});
await new Promise<void>((resolve) => server.once("listening", resolve));
const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

try {
  devApi = await startDevApi({ baseUrl, mailer: { send: async () => {} } });
  const { sent } = await runScenario({
    api: { baseUrl, fetch: globalThis.fetch, operator: devApi.dev },
    publicKeys: devApi.publicKeys,
    smtpUrl,
  });
  const failed = sent.filter((s) => !s.result.ok).length;
  console.log(JSON.stringify({ sent: sent.length - failed, failed, smtp: smtpUrl }));

  if (check) {
    const problems = missingArrivals(sent, await inbox.waitFor(sent.length, 10_000));
    console.log(JSON.stringify({ arrived: sent.length - problems.length, problems }));
    if (problems.length > 0) process.exitCode = 1;
  } else if (failed > 0) {
    process.exitCode = 1;
  }
} finally {
  server.close();
  await devApi?.close();
}
