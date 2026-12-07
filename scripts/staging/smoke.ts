/**
 * Checks a deployed Livery end to end: `pnpm smoke:staging`.
 *
 *   LIVERY_STAGING_URL          the deployment's origin, e.g. https://livery-staging.fly.dev
 *   LIVERY_STAGING_PUBLIC_KEYS  its signing key's public half, as JSON ({"<key id>": "<x>"})
 *   LIVERY_STAGING_RENDER_URL   its hosted Render server, e.g. https://livery-staging.fly.dev:8788
 *   LIVERY_IMAGES_URL           the images bucket's public origin
 *   LIVERY_SMOKE_EMAIL          an account on that deployment (sign up in its editor first, then
 *                               put its Account on a plan with room for three Workspaces each
 *                               run: docs/runbook.md, "Change an Account's plan")
 *   LIVERY_SMOKE_PASSWORD       its password; read from the environment, never printed
 *
 * It checks the health endpoint and the editor, then signs in as that account and runs the
 * reference app's scenario in its Account: three new Workspaces (Stayline's properties, their
 * slugs ending in this run's time), Account keys, `livery push --workspace`, Brands (logos
 * uploaded to the images bucket), designs and their text, details, a publish of each, the common
 * Booking confirmed published to all three, then the SDK, with the Account send key, fetching,
 * verifying and rendering every Template of every Workspace, sent to a local SMTP server. Then the
 * account, signed in as in the dashboard, drafts Seaside Inn's welcome subject and publishes it.
 * Last, the hosted Render server (docs/render-api.md) renders that email with the Account send
 * key, naming Seaside Inn's Workspace, and must render the Version and subject just published.
 * The Workspaces stay, so the account can open them in the editor afterwards.
 *
 * Locally, against the dev API serving the built editor (docs/runbook.md, "Try the production
 * editor locally"): LIVERY_STAGING_URL=http://localhost:8787, LIVERY_STAGING_PUBLIC_KEYS from
 * what it prints, LIVERY_IMAGES_URL=http://localhost:8787/images, LIVERY_SMOKE_EMAIL=
 * dev@livery.local and LIVERY_SMOKE_PASSWORD=livery-dev. For the Render server, start one in
 * hosted mode beside it and set LIVERY_STAGING_RENDER_URL=http://localhost:8788:
 *
 *   LIVERY_RENDER_MODE=hosted LIVERY_API_URL=http://localhost:8787 \
 *   LIVERY_PUBLIC_KEYS='<the same JSON>' pnpm --filter @livery/render-server start
 *
 * Output is JSON lines; exits 1 on the first failed check.
 */
import { missingArrivals } from "../../apps/reference-app/src/arrivals.ts";
import { runScenario } from "../../apps/reference-app/src/scenario.ts";
import { caller, sessionCookie } from "../../apps/reference-app/src/workspace.ts";
import { startSmtpServer } from "../../apps/reference-app/test/local-smtp-server.ts";
import { guestWelcome } from "../../apps/reference-app/src/livery.templates.ts";
import { checkRenderServer } from "./render-server-check.ts";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} (see scripts/staging/smoke.ts)`);
  return value;
}

const baseUrl = required("LIVERY_STAGING_URL").replace(/\/+$/, "");
const publicKeys = JSON.parse(required("LIVERY_STAGING_PUBLIC_KEYS")) as Record<string, string>;
const renderUrl = required("LIVERY_STAGING_RENDER_URL").replace(/\/+$/, "");
const imagesUrl = required("LIVERY_IMAGES_URL").replace(/\/+$/, "");
const email = required("LIVERY_SMOKE_EMAIL");
const password = required("LIVERY_SMOKE_PASSWORD");

function ok(check: string, detail: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ ok: check, ...detail }));
}

function fail(check: string, detail: string): never {
  console.log(JSON.stringify({ failed: check, detail }));
  process.exit(1);
}

/** Runs `check`, and fails with its error if it throws. */
async function step<T>(check: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    return fail(check, error instanceof Error ? error.message : String(error));
  }
}

// 1. The API is up, and it serves the editor.
const health = await fetch(new URL("/healthz", baseUrl));
if (!health.ok) fail("healthz", `${health.status} ${await health.text()}`);
ok("healthz");
const editor = await fetch(baseUrl);
const editorHtml = await editor.text();
if (!editor.ok || !editorHtml.includes('id="root"')) {
  fail("editor", `${editor.status}: no editor page at ${baseUrl}`);
}
ok("editor");

// 2. The reference app's whole scenario in the account's Account, sending to a local SMTP server.
const livery = { baseUrl, fetch: globalThis.fetch };
const run = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
const smtp = await startSmtpServer();
try {
  const { sent, sendKey, workspaces } = await step("render and send", async () => {
    try {
      return await runScenario({
        api: { ...livery, operator: { email, password } },
        publicKeys,
        smtpUrl: smtp.url,
        slugSuffix: run,
      });
    } catch (error) {
      // Free has one Workspace, and each run makes three more (docs/adr/0054), with their emails
      // and editors (docs/adr/0116).
      const limit = ["workspace", "template", "editor"].find((what) =>
        String(error).includes(`${what}_limit_reached`),
      );
      if (!limit) throw error;
      throw new Error(
        `${email}'s Account has no room on its plan for another ${limit === "template" ? "email" : limit}: put it on one with more (docs/runbook.md, "Change an Account's plan")`,
        { cause: error },
      );
    }
  });
  const seaside = workspaces["seaside-inn"];
  ok("workspaces", { slugs: Object.values(workspaces).map((w) => w.slug) });
  const failed = sent.filter((s) => !s.result.ok);
  if (failed.length > 0) fail("render and send", JSON.stringify(failed[0]));
  const problems = missingArrivals(sent, smtp.received);
  if (problems.length > 0) fail("arrivals", JSON.stringify(problems));
  ok("render and send", { sent: sent.length });

  // 3. The logos the scenario uploaded load from the public images bucket.
  const logo = /<img[^>]*\ssrc="([^"]+)"/.exec(smtp.received[0]?.mail.html || "")?.[1];
  if (!logo?.startsWith(`${imagesUrl}/`)) fail("logo", `logo URL ${logo ?? "missing"}`);
  const image = await fetch(logo);
  if (!image.ok || !image.headers.get("content-type")?.startsWith("image/")) {
    fail("logo", `${logo}: ${image.status} ${image.headers.get("content-type") ?? ""}`);
  }
  ok("logo", { url: logo });

  // 4. The account, signed in as in the dashboard, drafts Seaside Inn's welcome subject and
  // publishes it.
  const subject = `Welcome to Seaside Inn, {{ firstName }} (smoke ${Date.now()})`;
  const published = (await step("draft and publish", async () => {
    const cookie = await sessionCookie(livery, { email, password });
    const manager = caller(livery, { cookie, "livery-workspace": seaside.workspaceId });
    await manager("PUT", "/v1/templates/guest.welcome/slots/subject/en-US", { value: subject });
    return manager("POST", "/v1/publish");
  })) as { version?: number };
  if (typeof published.version !== "number") {
    fail("draft and publish", `no Version: ${JSON.stringify(published)}`);
  }
  ok("draft and publish", { template: "guest.welcome", version: published.version });

  // 5. The hosted Render server renders Seaside Inn's welcome email from that Version, with the
  // Account send key naming its Workspace, as a platform that doesn't run Node would.
  const rendered = await step("render server", () =>
    checkRenderServer(
      { renderUrl, sdkKey: sendKey, fetch: globalThis.fetch },
      {
        request: { template: guestWelcome.key, workspace: seaside.slug, data: guestWelcome.sample },
        subject: subject.replace("{{ firstName }}", guestWelcome.sample.firstName),
        version: published.version!,
      },
    ),
  );
  ok("render server", { url: renderUrl, ...rendered });
  console.log(JSON.stringify({ passed: true, editor: `${baseUrl}/w/${seaside.workspaceId}` }));
} finally {
  await smtp.close();
}
