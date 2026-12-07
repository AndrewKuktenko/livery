# Livery runbook

How Livery runs in production, and how to deploy it, roll it back, rotate the bundle signing key and release the SDK, the CLI, the send adapters and the Render server's image. Commands assume the repo root and a logged-in `fly` CLI. Replace `livery-api` with the real app name.

## What runs where

| Piece | Where | Config |
| --- | --- | --- |
| API (`apps/api/src/main.ts`) | Fly.io, process group `app`, region `iad`, 1 machine (shared-cpu-1x, 512 MB), always on. For the first pilot it also runs the pg-boss worker's jobs in the same process (docs/adr/0113) | `fly.toml`, `LIVERY_WORKER=inline` |
| Editor (the operator dashboard, `apps/editor`) | Built by Vite in the image's `editor` stage and served by the API on its own origin (docs/adr/0029) | `LIVERY_EDITOR_DIR`, set by `apps/api/Dockerfile` |
| pg-boss worker's jobs (`apps/api/src/worker-jobs.ts`: a common email's fan-out, the Sent log purge, sending-domain checks, notification rounds) | Inside the API's process (`LIVERY_WORKER=inline`, pg-boss on `DATABASE_DIRECT_URL`). The `worker` process group (`apps/api/src/worker.ts`, same image, no HTTP) stays defined, scaled to 0: the step up (docs/adr/0113) | `fly.toml` |
| Hosted Render server (`apps/render-server`, `POST /v1/render`, docs/render-api.md) | Same Fly app and image, process group `render`, scaled to 0 for the first pilot (docs/adr/0113); when up, always on, on port 8788 of the app's hostnames (Fly routes process groups by port, not path) | `fly.toml`, `LIVERY_RENDER_MODE`, `LIVERY_API_URL` |
| Migrations (`apps/api/src/migrate.ts`) | Fly `release_command`, once per deploy, before machines update | `fly.toml` |
| Postgres 17 | For the first pilot, a Neon project on the Launch plan, `aws-us-east-1`, always awake (SDKs poll every minute). The step up is Fly Managed Postgres (Basic), same region ("Cost" below) | secrets below |
| Bundles | Cloudflare R2, a private bucket | `LIVERY_R2_*` |
| Uploaded images (logos, header images) | Cloudflare R2, a second, public bucket served from its own custom domain | `LIVERY_R2_IMAGES_BUCKET`, `LIVERY_IMAGES_URL` |
| Livery's own mail and test sends | Amazon SES v2, from `mail.liverymail.com` and `test.liverymail.com` | `LIVERY_SES_REGION`, `AWS_*` |
| Remote MCP server for hosted assistants (`/mcp`, `apps/api/src/remote-mcp.ts`) and its OAuth server (`/v1/auth/oauth2/*`, `/.well-known/*`) | The API machines, on `LIVERY_BASE_URL` (which must be https). Stateless: any machine answers any request | none |
| Preview screenshots (MCP `preview` with `screenshot`) | Headless Chromium inside the API machines, only if the image is built with `SCREENSHOTS=1` (step 11) | `LIVERY_SCREENSHOTS` |
| Errors | Sentry; request bodies, cookies, headers, query strings and user IPs are never sent (`apps/api/src/sentry.ts`, proved by `apps/api/test/sentry.test.ts`) | `SENTRY_DSN` |
| The editor's errors and product events (docs/adr/0112) | Sentry project `livery-editor` and PostHog (US cloud, project "Livery", shared by staging and production, told apart by each event's `environment`). The API writes both public keys into the editor's page; the browser sends to the vendors directly. Proved by `apps/api/test/editor-telemetry.test.ts` and `apps/editor/e2e/telemetry.spec.ts` | `LIVERY_EDITOR_SENTRY_DSN`, `LIVERY_POSTHOG_KEY` |
| `liverymail`, `@liverymail/cli`, `@liverymail/send-smtp`, `@liverymail/send-mailgun`, `@liverymail/send-ses`, `@liverymail/send-resend`, `@liverymail/send-sendgrid` | npm, published by `.github/workflows/release.yml` on a `v*` tag | npm trusted publishing |
| Self-hosted Render server image (`apps/render-server/Dockerfile`) | `ghcr.io/andrewkuktenko/livery-render-server`, pushed by `.github/workflows/release.yml` on a `v*` tag, tagged with the SDK's version and `latest` | the workflow's `GITHUB_TOKEN` (`packages: write`) |

## Cost

For the first pilot (decided 2026-11-15, docs/adr/0113), production is as cheap as it can be while staying always on:

| Piece | Monthly |
| --- | --- |
| One `app` machine, shared-cpu-1x, 512 MB, always on (API and worker's jobs) | about $3.69, under Fly's $5 waiver |
| `worker` and `render` groups, 0 machines | $0 |
| Neon production project, Launch plan, always awake (SDKs poll every minute) | about $19 (compute by the CU-hour, plus storage) |
| Shared IPv4 (no dedicated one until the domain needs it) | $0 |

**The step up** is the plan in research/STACK.md, about $57 a month: Fly Managed Postgres Basic ($38, same private network), two 1 GB `app` machines ($13.40) so a deploy or a crash leaves one serving, a separate 512 MB `worker` machine ($3.69) and a dedicated IPv4 ($2), plus the `render` machine once the hosted Render server takes traffic. ADR 0113 says when to take it. To move the worker out: remove `LIVERY_WORKER` from `fly.toml`'s `[env]`, deploy with `--process-groups app,worker`, then `fly scale count worker=1`.

## Production secrets

Set with `fly secrets set NAME=value` (add `--stage` to set several before one deploy, then `fly secrets deploy`). Never commit them.

| Secret | Used by | Value |
| --- | --- | --- |
| `DATABASE_URL` | API | `livery_app` user on the **pooled** MPG host |
| `DATABASE_DIRECT_URL` | worker, and the API with `LIVERY_WORKER=inline` | `livery_app` user on the **direct** (unpooled) host (pg-boss needs a session for LISTEN and advisory locks). With `LIVERY_WORKER=inline` (fly.toml) the API refuses to start without it |
| `DATABASE_OWNER_URL` | release command | `livery_owner` user on the **direct** MPG host |
| `LIVERY_SIGNING_KEY` | API, worker | Ed25519 private JWK (see "Generate a signing key") |
| `LIVERY_AUTH_SECRET` | API | `openssl rand -hex 32` |
| `LIVERY_SECRETS_KEY` | API | the keyring Provider connections' secrets are encrypted with (docs/adr/0051): `<key id>:<key>`, the key `openssl rand -base64 32`, e.g. `k-2026-11:…`. Comma-separated during a rotation, the newest first (see "Rotate the secrets key"). Unset, the API runs but refuses to store or use a Provider connection (503 `secrets_unavailable`). Losing it loses every connection's secret: keep it in your password manager too |
| `LIVERY_BUILTIN_DOMAIN` | API | optional, default `mail.liverymail.com`: built-in sending sends as `<workspace slug>@` this. Built-in sending stays off (503 `sending_unavailable`) until #63 switches it on |
| `LIVERY_BASE_URL` | API | the public origin operators open, e.g. `https://app.livery.example`: the editor and the API share it. Sign-in only accepts requests from this origin (and `LIVERY_EDITOR_ORIGINS`) |
| `LIVERY_EDITOR_ORIGINS` | API | optional: other origins allowed to sign in, comma-separated. Not needed for the editor the API serves |
| `LIVERY_EDITOR_URL` | API | optional: the editor's origin, which invitation emails link to. Default: the first `LIVERY_EDITOR_ORIGINS` entry, else `LIVERY_BASE_URL` (right for the editor the API serves) |
| `LIVERY_GOOGLE_CLIENT_ID`, `LIVERY_GOOGLE_CLIENT_SECRET` | API | optional: the Google OAuth app's client ID and secret (see "Set up Google and GitHub sign-in"). Both set: the sign-in and sign-up pages offer Continue with Google. Neither: it's off. One without the other refuses to start (docs/adr/0115) |
| `LIVERY_GITHUB_CLIENT_ID`, `LIVERY_GITHUB_CLIENT_SECRET` | API | optional: the GitHub OAuth app's client ID and secret, the same way, for Continue with GitHub |
| `LIVERY_R2_ENDPOINT` | API, worker | `https://<id>.r2.cloudflarestorage.com` (bucket settings page) |
| `LIVERY_R2_BUCKET` | API, worker | the bucket name |
| `LIVERY_R2_ACCESS_KEY_ID`, `LIVERY_R2_SECRET_ACCESS_KEY` | API, worker | an R2 API token's S3 credentials, Object Read & Write, the bundle and images buckets only |
| `LIVERY_R2_IMAGES_BUCKET` | API, worker | the public images bucket's name (never the bundle bucket) |
| `LIVERY_IMAGES_URL` | API, worker | the images bucket's public https origin, e.g. `https://images.livery.example`. Every uploaded image's URL starts with it and goes into emails, so it must never change |
| `SENTRY_DSN` | API, worker | the Sentry project's DSN. Unset means Sentry is off |
| `SENTRY_TRACES_SAMPLE_RATE` | API, worker | optional, default 0 (no spans) |
| `SENTRY_ENVIRONMENT` | API, worker, editor | `production` (`fly.toml`'s `[env]`) or `staging` (`fly.staging.toml`'s): tags the server's errors, and the editor's errors and PostHog events. Default `production` |
| `LIVERY_EDITOR_SENTRY_DSN` | API (into the editor's page) | the `livery-editor` Sentry project's DSN, a public browser key, never `SENTRY_DSN`. Unset, the editor loads no Sentry (docs/adr/0112) |
| `LIVERY_POSTHOG_KEY` | API (into the editor's page) | the PostHog project token (`phc_…`), public by design. Unset, the editor loads no PostHog (docs/adr/0112) |
| `LIVERY_POSTHOG_HOST` | API (into the editor's page) | optional, default `https://us.i.posthog.com` |
| `LIVERY_SES_REGION` | API, worker | the SES region, e.g. `us-east-1`. Unset means no mail at all: sign-in links, invitations, test-address confirmations, test sends and notifications are refused. The worker sends the notifications that waited out their 10 minutes (docs/adr/0065) |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | API, worker | an IAM user allowed only `ses:SendEmail` on the two identities below |
| `LIVERY_MAIL_FROM` | API, worker | optional, default `Livery <no-reply@mail.liverymail.com>`: sign-in links, invitations, test-address confirmations, notifications |
| `LIVERY_TEST_SEND_FROM` | API | optional, default `Livery test <test@test.liverymail.com>`: test sends |
| `LIVERY_SES_CONFIGURATION_SET` | API | optional SES configuration set (event publishing, suppression) |
| `LIVERY_BUILTIN_SENDING` | API, worker | `on` switches built-in sending on (docs/adr/0059, "Switch built-in sending on" below). Unset or `off`, `POST /v1/send` answers 503 `sending_unavailable` for built-in sending and own domains can't be set up. `on` needs the three below, and the API and worker refuse to start without them |
| `LIVERY_BUILTIN_CONFIGURATION_SET` | API | the SES configuration set built-in sending sends through, which publishes Bounce and Complaint events to the topic below |
| `LIVERY_SES_NOTIFICATIONS_TOPIC` | API | that SNS topic's ARN. `POST /webhooks/ses` accepts only messages SNS signed for it |
| `LIVERY_BUILTIN_DOMAIN` | API | optional, default `mail.liverymail.com`: each Workspace sends as `<slug>@` it until its own domain is verified |
| `LIVERY_SCREENSHOTS` | API | optional: `off` stops the API from ever starting Chromium. Unset, it starts it on the first screenshot if the image has one (step 11) |
| `LIVERY_LINK_CHECKS` | API | optional: `off` stops the publish checks fetching the links designs show (docs/adr/0058). Unset, they're fetched from public addresses only |
| `LIVERY_API_URL` | Render server | the API's public origin it polls for bundles: the same as `LIVERY_BASE_URL` |
| `LIVERY_PUBLIC_KEYS` | Render server | unset in production: it trusts the keys built into the SDK (`packages/sdk/src/verify.ts`). Staging sets its own key's JSON |

`LIVERY_RENDER_MODE=hosted` is in `fly.toml`'s `[env]`, not a secret. Secrets reach every process group, so the Render server's machines hold the API's secrets too. Its process doesn't: `fly.toml` starts it through `apps/render-server/bin/render-env.sh`, which runs it with only the variables it reads (the ones above, `PORT`, `NODE_ENV`, `SENTRY_*`, `FLY_IMAGE_REF`; the script lists them), so the process rendering untrusted Liquid never holds `DATABASE_URL`, the signing key or the R2 and AWS credentials. Anyone who can run a command on the machine (`fly ssh console`) still can read them. A Render server that reads a new variable needs it added to the script's `ALLOWED` list (`test/render-env.test.ts` fails until it is). It refuses to start with `LIVERY_SDK_KEY` or `LIVERY_CACHE_DIR` set, so never set those on the app.

With `NODE_ENV=production` (set in `fly.toml`) the API refuses to start without `DATABASE_URL`, rather than serve the in-memory dev API. With `DATABASE_URL` set it refuses to start without `LIVERY_SIGNING_KEY`, `LIVERY_AUTH_SECRET`, all four `LIVERY_R2_*`, `LIVERY_R2_IMAGES_BUCKET` and an https `LIVERY_IMAGES_URL` (and refuses an images bucket that is the bundle bucket), so a missing secret fails the deploy's health check instead of serving from memory.

## First-time setup (a human does all of this once)

1. **Accounts.** Fly.io (with billing), Cloudflare (R2 enabled), Sentry (free Developer plan is enough), npm (2FA on), with an npm org named `liverymail` (free plan) that owns the CLI and the adapters: `@liverymail/cli`, `@liverymail/send-smtp`, `@liverymail/send-mailgun`, `@liverymail/send-ses`, `@liverymail/send-resend` and `@liverymail/send-sendgrid`. The org `livery` belongs to someone else (it publishes `@livery/core`, `@livery/react` and `@livery/next`; checked 2026-11-15), so the published packages use the SDK's name, `liverymail`, as their scope (DECISIONS.md). The private workspace packages (`@livery/contract`, `@livery/render`, `@livery/api`, …) keep the `@livery/` scope: they are never published.
2. **Fly app.** `fly apps create livery-api` and set `app` in `fly.toml` to the name you got.
3. **Postgres.** For the first pilot, production's database is a Neon project on the Launch plan instead, set up as staging's is ("Staging", Database), but always awake (docs/adr/0113): `DATABASE_URL` on its pooled host, `DATABASE_DIRECT_URL` and `DATABASE_OWNER_URL` on its direct host. The Fly Managed Postgres steps below are the step up. `fly mpg create --name livery-db --region iad --plan basic --pg-major-version 17` (the default is 16; Livery is built and tested on 17). Don't use `fly mpg attach`: it sets `DATABASE_URL` for a user we don't use. Instead create two users:
   - `fly mpg users create <cluster-id> -u livery_owner -r schema_admin` (owns the tables; runs migrations)
   - `fly mpg users create <cluster-id> -u livery_app -r writer` (the API and worker; never owns tables)

   The first migration creates the `livery_app` role only if it doesn't exist, so it adopts this user. MPG manages its users' privileges itself: `writer` holds `pg_read_all_data` and `pg_write_all_data`, and any GRANT or REVOKE naming one of its users fails with "MPG system roles cannot be modified". The migrations and pg-boss's setup see that membership and skip their grants; Versions stay read-and-insert-only through a trigger (`apps/api/test/managed-postgres.test.ts` plays this host). Before the first deploy, connect as `livery_owner` (`fly mpg connect`) and check that the app user can't bypass row-level security: `SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname IN ('livery_app', 'livery_owner');` must show `f`, `f` for `livery_app`. If it doesn't, stop: every query relies on RLS (docs/adr/0002). Copy the pooled and direct connection strings from the cluster's Connection tab and build the three `DATABASE_*` secrets.
4. **R2.** Create a private bucket for bundles (no public access, no custom domain). Create a second bucket for uploaded images and connect a custom domain to it (Settings → Custom Domains, e.g. `images.<domain>`; not the rate-limited `r2.dev` URL), and add a Cloudflare cache rule for that host with a long edge and browser TTL: image URLs name their content and are never overwritten. Then make one R2 API token with Object Read & Write scoped to both buckets. Set the four `LIVERY_R2_*` secrets, `LIVERY_R2_IMAGES_BUCKET` and `LIVERY_IMAGES_URL` (`https://images.<domain>`). Pick that domain for good: emails already sent keep pointing at it (docs/adr/0020-uploaded-images-live-in-a-public-bucket-under-content-addressed-urls.md).
5. **Sentry.** Create a Node project and set `SENTRY_DSN`. Also turn on the project's server-side data scrubbing and IP address protection, as a second layer; the API already sends nothing from requests.
6. **Signing key.** Generate the production key and bake its public half into the SDK (next section). This has to happen before the first SDK release, or the release workflow refuses to publish.
7. **Other secrets.** `LIVERY_AUTH_SECRET` and `LIVERY_BASE_URL` (`https://<app>.fly.dev` until a custom domain is set up; change it when the domain is).
8. **First deploy.** Set `LIVERY_API_URL` to the same origin as `LIVERY_BASE_URL`. `fly deploy --process-groups app --image-label "$(git rev-parse --short HEAD)"`, then `fly scale count app=1 worker=0 render=0 --yes` (one machine, docs/adr/0113; it also removes any worker or Render server machine a plain `fly deploy` made). Check `fly logs` for `{"migrated":true}` from the release command, then `{"worker":"started","inline":true,…}` and `{"listening":…}` from the one app machine, and `curl https://<app>.fly.dev/healthz` for `{"ok":true}`. Once the Render server is scaled up (`render=1`), `curl https://<app>.fly.dev:8788/healthz` too, and its log says `{"listening":…,"mode":"hosted"}`. Open `https://<app>.fly.dev/` in a browser: the editor's sign-in page loads. Optional: `fly ips allocate-v4` and `fly certs add app.<domain>`, then set `LIVERY_BASE_URL` and `LIVERY_API_URL` to `https://app.<domain>`. docs/render-api.md names the hosted Render server `https://<app>.fly.dev:8788` while the domain is deferred; once a custom domain points at the app, port 8788 answers on it too, with the same certificate. Its own hostname (`render.<domain>` on port 443, what docs/render-api.md promises later) needs its own Fly app, since Fly can't route a hostname or path to one process group ("The Render server" below).
9. **npm and GitHub.** Create a GitHub environment named `npm` (Settings → Environments), with required reviewers if you want a human to approve each publish. On npmjs.com, add a trusted publisher to each of the seven packages: GitHub Actions, repository `AndrewKuktenko/livery`, workflow `release.yml`, environment `npm`. The scoped six publish into the `liverymail` org (step 1), so its owner must be the one adding them. If npm won't let you configure a package that doesn't exist yet, do the first publish by hand (`pnpm release:check --tag vX.Y.Z`, then `npm publish .release/<tarball> --access public` for `liverymail-X.Y.Z.tgz` first, then `liverymail-cli-X.Y.Z.tgz` and the five `liverymail-send-*-X.Y.Z.tgz` adapters) and add the trusted publisher afterwards.
10. **Mail.** Livery's own mail and test sends go through SES v2 (`apps/api/src/mail/ses.ts`). In SES, verify the domain identities `mail.liverymail.com` and `test.liverymail.com` (Easy DKIM, a custom MAIL FROM, DMARC on liverymail.com), request production access to leave the sandbox, and create an IAM user allowed only `ses:SendEmail`. Set `LIVERY_SES_REGION`, `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. Without `LIVERY_SES_REGION` the API refuses to send, so magic-link sign-in, invitations and test sends fail; password sign-up still works. The Plan page's "contact Livery" link writes to `support@liverymail.com` (`LIVERY_SUPPORT` in `apps/editor/src/pages/plan-page.tsx`): set that mailbox up, or change the address, before launch.

11. **Preview screenshots.** Agents can ask `preview` for a PNG of the email (spec #1 story 65). The API renders it in headless Chromium via playwright-core, started on the first screenshot. The default image has no browser: the API still runs and those previews answer `screenshot_unavailable`. To turn them on, add to `fly.toml`

    ```toml
    [build.args]
      SCREENSHOTS = "1"
    ```

    which installs Chromium's headless shell and its system libraries into the image (`apps/api/Dockerfile`, a few hundred MB), and raise the `app` machines to `memory = "2gb"` (research/STACK.md budgets about $13/mo each). The browser loads only https images, fonts and stylesheets, with JavaScript off and no navigation (iframes, meta refreshes); the API fetches each one itself and refuses any host that resolves to a private, loopback, link-local or reserved address, checked at connect time (`apps/api/src/screenshots.ts`). Still keep the API machines off any private network that matters: that check is the only line.

### Generate a signing key

On a trusted machine, never on a shared CI runner:

```sh
pnpm --filter @livery/api signing-key --key-id livery-2026-11
```

It prints `LIVERY_SIGNING_KEY` (the private JWK; it goes only into `fly secrets set` and your password manager) and `publicKeys` (`{ "livery-2026-11": "<x>" }`). Put the public entry into `LIVERY_PUBLIC_KEYS` in `packages/sdk/src/verify.ts`, commit it, and release the SDK. The key ID must be the same in both.

## Staging

A second Fly app with its own database, R2 buckets and signing key, built from the same image. It is for testing only and sleeps when nobody uses it, so it costs about $0 (decided 2026-11-15; pilots run on production). Don't point a live app's SDK at it: one polling every minute keeps the API machine and the database awake, about $27 a month.

- **App:** `fly.staging.toml`. One 512 MB API machine in `iad` that stops after a few idle minutes and starts on the next request (about two seconds). The worker (the Sent log purge and a common email's fan-out to the Workspaces, docs/adr/0060) is scaled to 0: while it's off a common email's publish stays "Updating…". To test common emails, `fly scale count worker=1 -c fly.staging.toml`, then `worker=0` when done; the queued jobs run while it's up, and it keeps the database awake meanwhile. A sleeping staging leaves Fly's bill under its $5 waiver.
- **Render server:** the `render` process group, one 256 MB machine at `https://<app>.fly.dev:8788` (`LIVERY_STAGING_RENDER_URL`), hosted mode, stopping when idle like the API. It polls the API (`LIVERY_API_URL`) with staging's key (`LIVERY_PUBLIC_KEYS`), both secrets. While it runs, each Workspace it rendered for polls every minute and so keeps the API machine running; once no request reaches it for a few minutes it stops, and the API stops after it. Both running all month would be about $5.70, just over the waiver, so don't point anything at it that calls it constantly. Port 8788 on the shared IPv4 address costs nothing.
- **Database:** a Neon project on the organization's Launch plan (pay as you go, a card on file, a spending notification in the Neon console), Postgres 17, `aws-us-east-1`, autoscaling capped at 0.25 CU. It scales to zero after 5 idle minutes, so staging pays only for the minutes it's in use ($0.106 per CU-hour, $0.35 per GB-month stored). Each SDK poll reads the latest Version from the database (`apps/api/src/routes/bundle.ts`) and the worker polls its queue, so either keeps it awake. `neondb_owner` runs the migrations; `livery_app` is created in SQL, so it doesn't get Neon's BYPASSRLS. The migrations take the ordinary grant path.
- **Addresses (2026-11-14):** the editor and API at `https://staging.liverymail.com` (a Fly certificate; `A`/`AAAA` records in Cloudflare, DNS only), with `livery-staging.fly.dev` still allowed to sign in (`LIVERY_EDITOR_ORIGINS`). The Render server at `https://staging.liverymail.com:8788`. Images at `https://staging-images.liverymail.com` (the images bucket's custom domain, with a cache rule of a year). Production keeps `app.`, `api.` and `images.` for itself.
- **Mail:** SES in us-east-1 sends from the verified domain identities `mail.liverymail.com` and `test.liverymail.com` (Easy DKIM, MAIL FROM `bounce.<identity>`, DMARC `p=none` on `liverymail.com`). Both identities send through the configuration set `livery-own-mail` by default, which publishes bounces, complaints and rejects to the SNS topic `livery-ses-feedback`; its one subscription emails them to `support@liverymail.com`, and the account-level suppression list (bounces and complaints) stops sending to those addresses. The IAM user `livery-staging-ses` may send only from those two identities, through that configuration set (SES checks the set as a resource too, so a new default set needs adding to the policy), and from the verified Gmail address, which the sandbox also checks as a recipient. Production access was granted on 2026-11-19 (requested 2026-11-14, case 179470035400437): the account is out of the sandbox in us-east-1 and sends to any address, 50,000 emails a day at 14 a second. `support@liverymail.com` forwards to the founder's Gmail through Cloudflare Email Routing. No server Sentry until you add it.
- **The editor's errors and product events (docs/adr/0112):** the same Sentry project (`livery-editor`) and PostHog project as production, told apart by `environment`, which `fly.staging.toml` sets to `staging` (`SENTRY_ENVIRONMENT`). Set them with `fly secrets set --stage LIVERY_EDITOR_SENTRY_DSN='<livery-editor DSN>' LIVERY_POSTHOG_KEY='phc_…' -c fly.staging.toml`, then deploy. Check: open the editor, view the page source and find `<script type="application/json" id="livery-telemetry">` with `"environment":"staging"`; sign in, and the person appears in PostHog's Activity under an ID, with no email; run `setTimeout(() => { throw new Error("staging probe") })` in the browser console and the error appears in Sentry with `user.id` only and no query string in its URL. In PostHog's project settings keep "Discard client IP data" on and session recording off; in Sentry's, data scrubbing and "Prevent storing of IP addresses" on.

- **Continue with Google and GitHub (docs/adr/0115):** staging has OAuth apps of its own, separate from production's, registered with the callbacks `https://staging.liverymail.com/v1/auth/callback/google` and `https://staging.liverymail.com/v1/auth/callback/github` ("Set up Google and GitHub sign-in" below). Set them with `fly secrets set --stage LIVERY_GOOGLE_CLIENT_ID=… LIVERY_GOOGLE_CLIENT_SECRET=… LIVERY_GITHUB_CLIENT_ID=… LIVERY_GITHUB_CLIENT_SECRET=… -c fly.staging.toml`, then deploy. Check: `curl -s https://staging.liverymail.com/v1/sign-in-options` lists both, and the sign-in page shows both buttons. `livery-staging.fly.dev` can't use them: the callbacks are on `staging.liverymail.com`, so sign in there.

- **Set up or change it:** `scripts/staging/setup.sh`, a wizard you run. It walks through each dashboard, stages every secret with `fly secrets import` (never a file or argv), deploys, and ends with the smoke test. Non-secret settings land in `.env.staging` (gitignored), so a re-run skips what's done; stages 9 and 10 add SES and Sentry later.
- **Deploy a change:** `fly deploy -c fly.staging.toml --process-groups app,render --image-label "$(git rev-parse --short HEAD)"`. Name the groups: a plain `fly deploy` creates a machine for every group that has none, the worker included, and that worker then keeps the database awake until you scale it back to 0.
- **Add the Render server to a staging set up before it:** re-run `scripts/staging/setup.sh` (it adds `LIVERY_STAGING_RENDER_URL` to `.env.staging`, stages `LIVERY_API_URL` and `LIVERY_PUBLIC_KEYS`, deploys and runs `fly scale count app=1 render=1`), or by hand, with the values from `.env.staging`:

  ```sh
  fly secrets set --stage LIVERY_API_URL="$LIVERY_STAGING_URL" LIVERY_PUBLIC_KEYS="$LIVERY_STAGING_PUBLIC_KEYS"
  fly deploy -c fly.staging.toml --image-label "$(git rev-parse --short HEAD)"
  fly scale count app=1 render=1 -c fly.staging.toml --yes
  curl -s "$LIVERY_STAGING_URL:8788/healthz"   # {"ok":true}
  ```

  then add `LIVERY_STAGING_RENDER_URL='https://<app>.fly.dev:8788'` to `.env.staging`.
- **Check it:** `pnpm smoke:staging` with the variables listed in `scripts/staging/smoke.ts` (from `.env.staging`, plus your staging password). It checks `/healthz` and the editor, then sets Stayline up as that person and runs the reference app's scenario against it: its Workspaces, Theme with logos uploaded to R2, emails, a publish, and every Template rendered for every Workspace by the SDK with an Account send key and the staging public key. Then, signed in as that person, it drafts a Slot in Seaside Inn's Workspace and publishes it. Last, the Render server's `/healthz`, and Seaside Inn's welcome email rendered through it, which must be the Version and subject just published. The same script runs against the dev API serving the built editor, with a Render server in hosted mode beside it (its header says how).
- Staging's public key is in `.env.staging` (`LIVERY_STAGING_PUBLIC_KEYS`), not in `packages/sdk/src/verify.ts`: an app pointed at staging passes it as `publicKeys`.

## Set up Google and GitHub sign-in

Continue with Google and Continue with GitHub (docs/adr/0115) each need an OAuth app at the provider, one for production and one for staging, since each app's callback names one origin. Better Auth serves the callbacks under `/v1/auth`:

| Provider | Production callback | Staging callback |
| --- | --- | --- |
| Google | `https://app.liverymail.com/v1/auth/callback/google` | `https://staging.liverymail.com/v1/auth/callback/google` |
| GitHub | `https://app.liverymail.com/v1/auth/callback/github` | `https://staging.liverymail.com/v1/auth/callback/github` |

In general the callback is `${LIVERY_BASE_URL}/v1/auth/callback/<provider>`. If `LIVERY_BASE_URL` changes, change the apps too, or the provider refuses with `redirect_uri_mismatch`.

**Google** (Google Cloud console, a project for Livery):

1. APIs & Services → OAuth consent screen (Google Auth Platform → Branding): app name "Livery", support email `support@liverymail.com`, the app's home page (`https://liverymail.com/`), privacy policy (`https://liverymail.com/privacy/`) and terms (`https://liverymail.com/terms/`) links, and `liverymail.com` as an authorized domain. Audience: External. Data access: the scopes `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile` only. These are non-sensitive, so no verification review is needed. Publish the app ("In production"): while it's "Testing", only the test users listed there can sign in.
2. Credentials (Clients) → Create → OAuth client ID → Web application, named "Livery production" (or "Livery staging"). Authorized JavaScript origins: `https://app.liverymail.com` (or `https://staging.liverymail.com`). Authorized redirect URIs: the callback above.
3. Copy the client ID (`….apps.googleusercontent.com`) and secret (`GOCSPX-…`) into `LIVERY_GOOGLE_CLIENT_ID` and `LIVERY_GOOGLE_CLIENT_SECRET` (`fly secrets set --stage …`, with `-c fly.staging.toml` for staging), and keep them in the password manager.

**GitHub** (github.com → Settings → Developer settings → OAuth Apps → New OAuth App; an organization's own settings if it should own the app):

1. Application name "Livery" (or "Livery staging"), homepage URL `https://app.liverymail.com` (or staging's), authorization callback URL: the callback above. Leave "Enable Device Flow" off.
2. Register, then "Generate a new client secret". Copy the client ID (`Ov23…`) and the secret into `LIVERY_GITHUB_CLIENT_ID` and `LIVERY_GITHUB_CLIENT_SECRET`. GitHub shows the secret once.
3. Upload Livery's mark as the app's logo, so the consent page shows it.

Livery asks Google only for `openid email profile` and GitHub only for `read:user user:email`. It keeps the person's email, name and their ID at the provider, never the provider's tokens (docs/adr/0115). Deploy after setting the secrets. Then check: `curl -s https://app.liverymail.com/v1/sign-in-options` answers `{"providers":["google","github"]}`, and continuing with each from a private window signs a new person up into an Account and Workspace of their own. Turning a provider off is unsetting both of its secrets: people who signed up through it then sign in with an emailed link.

## Deploy

```sh
fly deploy --process-groups app --image-label "$(git rev-parse --short HEAD)"
```

- Name the groups that have machines: a plain `fly deploy` creates a machine for every group that has none, so it would start a `worker` and a `render` machine beside the one app machine (staging hit this, "Staging" above). If it happens, `fly scale count app=1 worker=0 render=0 --yes`. Once the Render server or a separate worker is scaled up, add its group: `--process-groups app,render`.
- Fly builds `apps/api/Dockerfile`: an `editor` stage builds the editor with Vite, and the final image installs the production dependencies (no build step for the API: Node runs the TypeScript sources) and copies the editor's `dist/` in. Then it runs `node src/migrate.ts` in a temporary machine, and if it succeeds updates the machines one at a time. A failed migration stops the deploy and leaves the old release running.
- Machines drain on SIGINT (`kill_timeout` 30 s): the API stops accepting connections and finishes in-flight requests, then, with the worker inline, finishes the jobs it's running (a separate worker does the same). With one app machine, a deploy leaves a short gap while it restarts: SDK polls in that gap fail and are tried again on the next one, and jobs sent meanwhile wait in Postgres.
- Watch with `fly logs` and `fly status`. Errors go to Sentry, tagged with the image as the release.
- Migrations must work with the previous release's code too (add columns before using them, drop them a release later), because rolling deploys run old and new code side by side and a rollback runs old code against the new schema.

### Try the production editor locally

The editor in the image is `pnpm --filter @livery/editor build` served by the API. To check that build before deploying:

```sh
pnpm --filter @livery/editor build
LIVERY_EDITOR_DIR="$PWD/apps/editor/dist" pnpm --filter @livery/api dev
```

and open http://localhost:8787 (not Vite's 5173). It runs the in-memory dev API, so sign in with the dev password it prints. Deep links (reload on a Template page) must load the editor, and `/assets/*` must answer with `cache-control: public, max-age=31536000, immutable`.

### Check the remote MCP server

After a deploy that touches it, check that `/mcp` answers a request without a token with 401 and the resource metadata pointer:

```sh
curl -si -X POST "$LIVERY_BASE_URL/mcp" | grep -i '^www-authenticate'
# Bearer resource_metadata="https://…/.well-known/oauth-protected-resource/mcp", scope="agent"
```

Only the base URL's host serves it (docs/adr/0114): on `api.liverymail.com`, `/mcp` answers 404 with a message naming `https://app.liverymail.com/mcp`.

Then connect an assistant as README.md "Connect a hosted assistant" says. Claude Code is the quickest: `claude mcp add --transport http livery "$LIVERY_BASE_URL/mcp"`, then `/mcp` in Claude Code.

- Each grant may make 120 requests a minute (`DEFAULT_ASSISTANT_RATE_LIMIT`). It's counted per machine, in memory, so with 2 machines an assistant can get up to twice that, and a deploy resets the count.
- A Member disconnects an assistant under **Connected assistants**. To stop every assistant at once in an incident, delete their tokens: `DELETE FROM assistant_access_tokens; DELETE FROM assistant_refresh_tokens;` as `livery_owner`. They then have to ask their Members again.

## The Render server

**Hosted** (the `render` process group). It deploys with the app: same image, same `fly deploy`. After a deploy that touches it:

```sh
curl -s "https://<app>.fly.dev:8788/healthz"   # {"ok":true}
fly logs | grep '"type":"poll_failed"'          # nothing, or a Workspace whose key was revoked
```

`pnpm smoke:staging` renders an email through staging's. It keeps no request bodies, data or rendered emails anywhere (docs/adr/0041): its access log is metadata only, and it has no disk cache. Rate limits (50 a second, bursts of 100, per Workspace, and SDKs for keys it hasn't seen made at most 10 a second, bursts of 50) are per machine and in memory, so `render=2` doubles a Workspace's real limit and a deploy resets it. A key Livery refuses gets `unauthorized` for a minute without Livery being asked again.

The `render` process shares the app's secrets with the API and the worker, and `bin/render-env.sh` is what keeps them out of its environment. A separate Fly app (its own `fly.render.toml`, image and secrets: only `LIVERY_API_URL`, `LIVERY_PUBLIC_KEYS` and `SENTRY_DSN`) is the stronger isolation: no secret of the API's would be on its machines at all, and it would get its own hostname (`render.<domain>` on 443). It isn't done yet because staging must stay at $0, and a second app's machine and IPv4 address would cost money; move to it when the domain is set up or before the hosted Render server takes real traffic, whichever comes first.

**Self-hosted image** (`ghcr.io/andrewkuktenko/livery-render-server`). `.github/workflows/release.yml` builds `apps/render-server/Dockerfile` for linux/amd64 and linux/arm64 on every `v*` tag, after the npm publish, and pushes it tagged `X.Y.Z` (the SDK's version) and `latest`. CI's `render-image` job builds and tests it on every pull request (`pnpm test:render-image`). For a version npm already has, the same workflow pushes the image alone when run by hand: `gh workflow run release.yml --ref main -f version=X.Y.Z` (it skips the npm publish and refuses a version that isn't the SDK's in that checkout). 0.1.0 went to npm by hand, so its image is pushed this way. Once, around the first release:

1. Nothing to store: the workflow pushes with its own `GITHUB_TOKEN`, and its `image` job asks for `packages: write`.
2. After the first push, open the package (your GitHub profile → Packages → `livery-render-server`) → Package settings. Check it's linked to this repository (the image's `org.opencontainers.image.source` label links it), give the repository **Write** under "Manage Actions access" if a later push is refused, and change its visibility to **Public**, or `docker pull` asks customers to sign in. GitHub doesn't charge for public packages.

## Roll back

**The app.** Find the last good image and redeploy it:

```sh
fly releases --image
fly deploy --image registry.fly.io/livery-api:<label-or-deployment-id>
```

This reuses the current `fly.toml` and secrets, and runs the release command again from the old image, which has nothing new to apply. It does not undo migrations: if a migration broke things, write a new forward migration. If a secret change caused the problem, set the old value back with `fly secrets set`.

**A Workspace's emails.** That isn't a deploy. A Manager rolls their Workspace back to an earlier Version from the editor or `POST /v1/versions/{number}/rollback`; it publishes the old bundle as a new Version (docs/adr/0005), and SDKs pick it up on their next poll.

## Rotate the bundle signing key

SDKs only run bundles signed by a key in their built-in `LIVERY_PUBLIC_KEYS` (docs/adr/0008). So the SDK has to trust the new key before the API signs with it.

**Planned rotation**

1. Generate a new key with a new key ID (see "Generate a signing key").
2. Add its public half to `LIVERY_PUBLIC_KEYS` next to the current one, release the SDK, and tell customers to upgrade. Give them time; there is no SDK version telemetry yet.
3. Switch the API: `fly secrets set LIVERY_SIGNING_KEY='<new private JWK>'`. From now on every publish and rollback is signed with the new key.
4. Re-sign every Workspace's current manifest, so SDKs that trust only the new key can load bundles nobody has published since. List the Workspaces (as `livery_owner`, which isn't subject to RLS: `fly mpg connect`, then `SELECT DISTINCT workspace_id FROM versions;`), then run on a machine:

   ```sh
   fly ssh console -C "node src/resign-manifests.ts <workspace-id> <workspace-id> ..."
   ```

   It prints `{"keyId":"<new>","resigned":N,"skipped":M}`; skipped ones have never published. Only the signature and key ID change: the signed payload keeps the same Workspace, Version number and bundle hash, so the SDK's Workspace binding and its refusal of older Versions (docs/adr/0014) still pass, and the bundle files and ETags stay the same, so SDKs that already hold a bundle keep it.
5. In a later SDK release, remove the old public key. Older Versions signed with it get re-signed if anyone rolls back to them.

**Compromised key.** Do the same, compressed: release an SDK that has the new key and drops the old one, switch the API's key (step 3), re-sign (step 4), and tell customers to upgrade now. SDKs that haven't upgraded refuse new-key bundles and keep serving their last good bundle until they do. Revoke the old key everywhere it was stored.

## Rotate the secrets key

`LIVERY_SECRETS_KEY` encrypts every Provider connection's secret (docs/adr/0051). Rotate it on a schedule, when someone who held it leaves, and at once if it leaked.

1. Make a new key with a new ID: `echo "k-$(date +%Y-%m):$(openssl rand -base64 32)"`.
2. Put it first, keeping the old one after it: `fly secrets set LIVERY_SECRETS_KEY='<new>,<old>'`. New and changed connections are sealed with the new key; old ones still open with the old.
3. Reseal every connection with the new key. List the Accounts (as `livery_owner`: `fly mpg connect`, then `SELECT DISTINCT account_id FROM provider_connections;`), then run on a machine:

   ```sh
   fly ssh console -C "node src/reseal-secrets.ts <account-id> <account-id> ..."
   ```

   It prints `{"keyId":"<new>","resealed":N,"current":M}`; run it again and `resealed` is 0.
4. Drop the old key: `fly secrets set LIVERY_SECRETS_KEY='<new>'`.

**Leaked key.** Rotate as above, then ask each Account with a connection to replace its provider secret at the provider (a new API key or SMTP password) and enter the new one: whoever has the old key and a copy of the database can read the old secrets.

## Switch built-in sending on

Built-in sending (docs/adr/0059) is off until the founder switches it on. It sends real email from Livery's SES account, so do it only after SES production access is granted.

**Production (2026-11-25).** Steps 1 to 3 are done in the AWS account, in us-east-1: the SNS topic `livery-ses-notifications`, the configuration set `livery-builtin` (its event destination publishes hard bounces and complaints to that topic), the topic's HTTPS subscription to `https://app.liverymail.com/webhooks/ses` (confirmed by the API), and the IAM user `livery-production-ses`'s inline policy `livery-production-ses-send`, which allows `ses:SendEmail` on `identity/*` and the two configuration sets, and the four identity actions on `identity/*`. That policy was saved late on 2026-11-25: this paragraph had said it was widened that morning, but the console still showed the first, narrow one, so every built-in send from 15:03 UTC until then was refused (403 `AccessDeniedException` on `configuration-set/livery-builtin`). The first send that went out was from the dashboard's Send, from an Account with no provider connected, right after the save. `LIVERY_BUILTIN_CONFIGURATION_SET` and `LIVERY_SES_NOTIFICATIONS_TOPIC` are set on `livery-api`. The switch itself is `fly secrets set LIVERY_BUILTIN_SENDING=on` (off: `fly secrets unset LIVERY_BUILTIN_SENDING`); the worker runs inline there (docs/adr/0113), so nothing is scaled. The privacy policy, the Terms and the site describe built-in sending (docs/privacy-policy.md "Livery's own sending"): switch it on only with them published, and change them in the same pull request as anything that changes what it does.

1. **The domain.** In SES, verify `mail.liverymail.com` (or what `LIVERY_BUILTIN_DOMAIN` names) with Easy DKIM and a custom MAIL FROM, and put DMARC on `liverymail.com`.
2. **Notifications.** Create an SNS topic (e.g. `livery-ses-notifications`) and a configuration set (e.g. `livery-builtin`) with an event destination publishing `Bounce` and `Complaint` events to it. Subscribe `https://<API origin>/webhooks/ses` to the topic over HTTPS: the API confirms the subscription itself once step 4 is deployed, so subscribe after it (or click "Request confirmation" in the SNS console then).
3. **IAM.** Allow the API's IAM user `ses:SendEmail` on the account's identities in the region (`arn:aws:ses:<region>:<account>:identity/*`: own domains are identities created at runtime) and on both configuration sets (`configuration-set/livery-own-mail` and `configuration-set/livery-builtin`: SES checks the set as a resource too, and refuses the send without it). Allow `ses:CreateEmailIdentity`, `ses:GetEmailIdentity`, `ses:PutEmailIdentityMailFromAttributes` and `ses:DeleteEmailIdentity` on `identity/*`. The worker uses the same user. Then prove it with step 5: a policy that was never saved looks the same from here.
4. `fly secrets set LIVERY_BUILTIN_SENDING=on LIVERY_BUILTIN_CONFIGURATION_SET=livery-builtin LIVERY_SES_NOTIFICATIONS_TOPIC=arn:aws:sns:<region>:<account>:livery-ses-notifications`. The worker must run (`fly scale count worker=1`): it checks waiting own domains every 5 minutes and logs `{"job":"sending-domain-check","checked":N,"verified":N,"failed":N}`.
5. Check: send with a live send key to an address you own, and see it arrive from `<slug>@mail.liverymail.com`.

Each Account sends at most 100 emails a UTC day from Livery's address until a Workspace's own domain is verified. Above 5% permanent bounces or 0.1% complaints over 7 days (with at least 20 sent in them), the API pauses the Account's built-in sending and emails its Owners. To switch it off again, unset `LIVERY_BUILTIN_SENDING`: sends answer 503 and own domains stay as they are.

## Turning Stripe off (once, December 2026)

Livery is free (docs/adr/0124); the release that says so drops `account_billing` and Stripe's webhook. In this order:

1. **Before deploying**, list who pays: `fly postgres connect` (or Neon's console) and `select a.id, a.name, a.plan, b.stripe_subscription_id from account_billing b join accounts a on a.id = b.account_id where b.stripe_subscription_id is not null;`. Keep the list.
2. **Cancel their subscriptions in Stripe** (Dashboard → Subscriptions → each → Cancel → immediately; refund the unused part if you like). Email each Owner that Livery is free now and they keep their plan.
3. **Deploy.** The migration `free_and_open_source` drops `account_billing`, sets Free to 5 Workspaces / 10 emails each / no editor limit, and lifts `brand`, `team` and `platform` to at least that.
4. `fly secrets unset STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET LIVERY_STRIPE_MANAGED_PAYMENTS` from your own terminal.
5. In Stripe: delete the webhook endpoint (`/webhooks/stripe`) and the restricted key, archive the `livery_*` products, and switch off the billing portal.

## Paid plans (removed)

The steps below are kept for the record of ADR 0123 only; the code they describe is gone.

1. **Activate Managed Payments** in the Stripe dashboard (Settings → Managed Payments → Get started). Stripe reviews eligibility; the products below carry the tax code it needs.
2. **Put the plans into Stripe.** With a key that can write products, prices and billing portal configurations (a restricted key made for this, deleted afterwards, or the secret key from your own terminal): `STRIPE_SECRET_KEY=… node apps/api/src/set-up-billing.ts`. It makes a product per plan (`livery_brand`, …), a monthly and a yearly price under lookup keys (`livery_team_yearly`), each before tax, and the billing portal's configuration, and prints their IDs. Run it again after changing a price in `PAID_PLANS` (`packages/contract/src/billing.ts`): the new price takes the lookup key, and whoever pays the old one keeps it.
3. **The plans' rows.** `plans` needs a row for each paid plan, or its payment can't put an Account on it (the Plan page offers only plans that have one). Production's, which `PAID_PLAN_DEFINITIONS` records:

   ```sh
   fly ssh console -C "node src/set-plan.ts define brand --monthly 3000 --daily 100 --workspaces 1 --editors 5"
   fly ssh console -C "node src/set-plan.ts define team --monthly 3000 --daily 100 --workspaces 5"
   fly ssh console -C "node src/set-plan.ts define platform --monthly 3000 --daily 100 --workspaces 25"
   ```

4. **The webhook endpoint.** In Stripe's Workbench → Webhooks, add `https://<API origin>/webhooks/stripe` for `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused` and `customer.subscription.resumed`. Its signing secret (`whsec_…`) is `STRIPE_WEBHOOK_SECRET`.
5. **The API's key.** A restricted key (`rk_live_…`) with: Checkout Sessions write, Prices read, Subscriptions write (reading one, and cancelling it when its Account is deleted), Customer portal write (sessions) and read (configurations). Nothing else: it can't refund, read cards or change webhooks.
6. **Failed payments.** In Stripe's Billing settings (Subscriptions and emails → Manage failed payments): retry on Stripe's schedule, and when all retries fail **cancel the subscription**. That is what moves the Account to Free, as the Terms say. Leave the emails about failed payments and expiring cards on.
7. `fly secrets set STRIPE_SECRET_KEY=… STRIPE_WEBHOOK_SECRET=…` from your own terminal (not through an assistant, and never in a file).
8. Check: on a Free Account's Plan page choose a plan, pay, and see the Plan page say what the Account pays for within a minute; open Manage billing and cancel; see the end date. In a sandbox the card `4242 4242 4242 4242` pays.

To switch it off: `fly secrets unset STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET`. Accounts that pay keep their plans and Stripe keeps charging them, but Livery stops hearing of changes (Stripe retries deliveries for three days), so switch it back on, or cancel their subscriptions in Stripe and set their plans by hand. An Account's Stripe customer and subscription IDs are in `account_billing`.

A plan set by hand (below) and a paid one don't fight: a payment that's live now sets the plan, and only the ending of the payment the Account is on moves it to Free.

### Change an Account's plan

Every Account starts on Free: 3,000 built-in sends a month, 100 a day, 1 Workspace, 5 emails and 1 editor (docs/adr/0054, 0116). To give one more, define a plan (once; defining it again changes it for every Account on it) and put the Account on it. The Account's ID is in the editor's address bar in its Account area (`/a/<account-id>`).

```sh
fly ssh console -C "node src/set-plan.ts define team --monthly 50000 --daily 2000 --workspaces 10"
fly ssh console -C "node src/set-plan.ts assign team <account-id> [<account-id> ...]"
```

`--templates <count>` limits the Account's emails (each common email once, and each Workspace's own; a Workspace's copy of a common email doesn't count) and `--editors <count>` the people who can edit (Owners, Admins, Managers and Editors, and invitations waiting to make someone one; Viewers don't count). Leave either out for no limit; defining a plan again without one takes its limit away. For example, the plan that sells one Workspace with 5 editors and any number of emails:

```sh
fly ssh console -C "node src/set-plan.ts define brand --monthly 3000 --daily 100 --workspaces 1 --editors 5"
```

They print `{"defined":{...}}` and `{"assigned":N}`. `assign free <account-id>` puts one back. A smaller plan keeps the Workspaces, emails and people the Account has, and they keep editing and publishing; it only stops new ones. Staging's smoke test makes a Workspace each run, so put its Account on a plan with room (e.g. `define staging --monthly 3000 --daily 100 --workspaces 1000`, which has no limit on emails or editors).

### Resume a paused Account

Once the Owner has dealt with the cause (cleaned their lists, stopped sending what people didn't ask for):

```sh
fly ssh console -C "node src/resume-sending.ts <account-id> [<account-id> ...]"
```

It prints `{"resumed":N}`. The Account's bounces and complaints so far are forgotten, so the rates start over.

## The Sent log purge

Every minute the worker sends the notification emails that waited out their 10 minutes (docs/adr/0065) and logs `{"job":"notification-round","sent":N}` when it sent any. Staging runs no worker: there, a notification that waits goes with the person's next one of its kind, after the 10 minutes.

The worker clears recipients, subjects, HTML and error messages older than 30 days from the Sent log every day at 03:17 UTC (docs/adr/0052), and logs `{"job":"sent-log-purge","purged":N}`. Staging runs no worker, so its rows aren't purged. To run it by hand: `fly mpg connect`, then `SELECT purge_sent_emails();`.

When an Owner deletes an Account, the worker removes its published files and uploaded images from both R2 buckets (docs/adr/0120) and logs `{"job":"stored-files-remove","owners":N,"removed":M}`. A failed try logs the owners' IDs with the error and is tried again, eight times over about four hours; `{"storedFilesLeft":{"owners":[…]}}` means the job couldn't be queued at all. The privacy policy promises the files gone within 30 days, so after either line with no success line following it, remove them by hand: in the Cloudflare dashboard, open each bucket (bundles and images), open the folder named by each ID and delete what's in it. Staging runs no worker, so nothing is removed there.

## Release the SDK, CLI, send adapters and Render server image

1. Bump `version` in `packages/sdk/package.json`, `packages/cli/package.json`, `packages/send-smtp/package.json`, `packages/send-mailgun/package.json`, `packages/send-ses/package.json`, `packages/send-resend/package.json` and `packages/send-sendgrid/package.json` to the same `X.Y.Z` and merge to `main` (the first release is `0.1.0`). The adapters' peer dependency on liverymail is `>=0.1.0 <1` when packed: raise its floor only when an adapter needs a newer SDK.
2. Tag and push: `git tag vX.Y.Z && git push origin vX.Y.Z`.
3. `.github/workflows/release.yml` runs `pnpm check`, then `pnpm release:check --tag vX.Y.Z`: it emits JS and declarations with `tsc`, assembles each package's `dist/` (vendoring the private workspace packages, docs/adr/0018), packs with `pnpm pack`, runs `publint --strict` and `attw --profile esm-only` on the tarballs, smoke-tests the built SDK and CLI, and checks the release gate (tag matches every package's version, `LIVERY_PUBLIC_KEYS` isn't empty). Then it publishes liverymail, then the CLI and the five adapters, with npm trusted publishing and provenance. Then its `image` job builds the Render server's image, runs `pnpm test:render-image` against it, and pushes it to ghcr.io as `X.Y.Z` and `latest` ("The Render server" above).

Run `pnpm release:check` locally to see the same checks without publishing; tarballs land in `.release/`.

## Checked on staging, and what still isn't

Staging (Fly and Neon, above) checked these on 2026-11-06:

- The Docker image builds on Fly's builder and boots. The release command applies the migrations and installs pg-boss on real Postgres: first Fly Managed Postgres, then Neon (Postgres 17).
- The pg-boss worker started and ran on Fly Managed Postgres as the app role. Staging no longer runs one (v1 queues no jobs).
- The editor is served by the API. A deep link such as `/w/<id>/templates/<key>` loads the editor, `/assets/*` are sent with `public, max-age=31536000, immutable`, and `index.html` with `no-cache`.
- R2: `pnpm smoke:staging` publishes, the SDK fetches and verifies the bundles, and the uploaded logos load over https from the images bucket's `r2.dev` URL with an `image/*` content type.
- SES: a magic-link sign-in, a test-address confirmation and a test send all arrived, in the SES sandbox to a Gmail address.
- Sign-in rate limits count each visitor by `Fly-Client-IP`. Fly's proxy overwrites a `Fly-Client-IP` the visitor sends, but keeps a visitor's `X-Forwarded-For` and appends to it, so that header can't be trusted.

And on 2026-11-14:

- The worker runs on Neon as the app role (`{"worker":"started"}`, with the common-template queues), and the API image starts: it crashed on boot until `scripts/docker/link-peer-dependencies.ts` linked send-smtp's nodemailer.
- Mail from a verified domain: a magic-link sign-in from `no-reply@mail.liverymail.com` reached a Gmail inbox (not spam) with SPF, DKIM (`mail.liverymail.com`) and DMARC all passing.
- The images bucket's custom domain (`staging-images.liverymail.com`) and its cache rule: `pnpm smoke:staging` uploads a logo there and reads it back as `image/png`.

And on 2026-11-15:

- Sentry (org `livery-5k`, US; projects `livery-server` and `livery-editor`, one each for both environments, told apart by `SENTRY_ENVIRONMENT`; the org's data scrubbing and IP scrubbing on). An error captured on staging through the API's own Sentry setup, carrying a resident's email and name in a request body, a session cookie, an `Authorization` header, a user email and IP, was stored with none of them. An uncaught error in the staging editor arrived with the person's ID only and its URL's query and fragment gone.
- PostHog (US, one project "Livery" for both environments, IP anonymization on, recording off): the staging editor's page views, `signed in` and `$identify` arrived, each with `environment: staging`.

Not yet checked anywhere:

- Sentry and PostHog in production: set `SENTRY_DSN`, `LIVERY_EDITOR_SENTRY_DSN` and `LIVERY_POSTHOG_KEY` on the production app (the same values as staging's), then repeat the two checks above with `production`.
- Preview screenshots run in the e2e suite, with the Chromium that `playwright install` fetches on a developer machine, not in the image. If you build with `SCREENSHOTS=1`, check after the deploy that an MCP `preview` with `screenshot: "mobile"` returns an image, and watch the machines' memory.
- Connecting real hosted assistants (Claude, ChatGPT) to a deployed `/mcp`. The tests connect a real `@modelcontextprotocol/client` (2.4.0) in process, and the e2e suite one over HTTP to the dev API, but no hosted assistant has connected to staging yet.
- Publishing to npm (`release.yml`). `pnpm release:check` runs the same checks in CI, but nothing has been published yet.
- The Render server on Fly (the `render` process group, port 8788 with the TLS handler on the shared IPv4 address) and its image on ghcr.io. Locally, the API image ran the group's command in hosted mode against the dev API and `pnpm smoke:staging` rendered through it; the self-hosted image passes `pnpm test:render-image`. After the first staging deploy, run `pnpm smoke:staging` and check that `fly status` shows the `render` machine stopping when idle.
