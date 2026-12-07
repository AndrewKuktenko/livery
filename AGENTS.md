# Livery

## Commands

- `pnpm check`: lint (Oxlint, Prettier), typecheck, glossary check, all tests on PGlite. Run before every commit; the pre-push hook and CI run it too.
- `pnpm vitest run --project api` or `--project sdk`: one test seam (`--project cli` runs the CLI's own few, which load files the way Node does). Add a file path to narrow further.
- `pnpm test:pg`: the API tests on postgres:17 via Testcontainers (needs Docker; CI runs it).
- `pnpm format`: Prettier and Oxlint fixes.
- `pnpm db:generate`: after editing `apps/api/src/db/schema.ts`, writes a SQL migration to `apps/api/drizzle/`. Commit it.
- `pnpm dev`: the API on port 8787 with an in-memory PGlite and a seeded dev person (`dev@livery.local`, password `livery-dev` on every start, or `LIVERY_DEV_PASSWORD`; signing in with an emailed link clears it until the next start, ADR 0024), Workspace, developer key and send key (printed on start as `cliKey` and `sdkKey`; emails and test sends print to stdout and are listed at http://localhost:8787/dev/outbox), plus the editor on http://localhost:5173.
- `pnpm preview`: this checkout's API and editor, like `pnpm dev` but on ports of its own, so a worktree runs beside the others; prints the editor's address and the `LIVERY_API`/`LIVERY_EDITOR` a seed script needs.
- `pnpm test:e2e`: the editor's Playwright smoke tests (own API and `vite preview` of the built editor, shared by workers numbering half the CPUs, 2 on CI; not in `pnpm check`). First run `pnpm --filter @livery/editor exec playwright install chromium`. Its ports come from a hash of the checkout's path, so worktrees run side by side; `LIVERY_E2E_API_PORT` and `LIVERY_E2E_EDITOR_PORT` override them.
- `pnpm test:e2e:linux [playwright args]`: the same tests in CI's Linux image at 2 CPUs (Docker), for failures only CI shows; `LIVERY_LINUX_CPUS=0.7` slows it further. Traces land in `apps/editor/test-results-linux/`.
- `pnpm release:check`: builds `liverymail`, the CLI and the five send adapters into `dist/`, packs them into `.release/` and runs publint and attw (CI's `pack` job). Production deploy, rollback, key rotation and npm releases: `docs/runbook.md`.
- `pnpm smoke:consumer [--node <path>]`: after `release:check`, installs the tarballs into a scratch npm project and runs an ESM and a CommonJS consumer (CI runs it on Node 20.19), then installs liverymail and the CLI into a CommonJS app on Zod 3 beside `openai@4` and pushes its Templates file to a stand-in API.
- `pnpm smoke:staging`: the reference app's scenario, then a Slot drafted and published, signed in, in one of its Workspaces, then that Version rendered by the hosted Render server, against a deployed Livery (variables in `scripts/staging/smoke.ts`, which also says how to run it against the dev API). `scripts/staging/setup.sh` sets staging up; see `docs/runbook.md`.
- `pnpm --filter @livery/render-server start`: the Render server on port 8788, self-hosted by default (`LIVERY_SDK_KEY`, and against the dev API `LIVERY_API_URL` and `LIVERY_PUBLIC_KEYS`; every variable is in `apps/render-server/src/config.ts`). After changing `packages/contract/src/render-api.ts`, `pnpm --filter @livery/render-server openapi` rewrites `apps/render-server/openapi.json`; a test fails while it's stale.
- `pnpm test:render-image`: builds the Render server's Docker image (`apps/render-server/Dockerfile`), runs it as `docs/render-api.md` says, and runs each example there (`apps/render-server/examples`) in its language's official image (needs Docker; CI's `render-image` job). `pnpm check` only checks the doc's blocks match the example files.
- `pnpm smoke:mailpit`: the reference app sends every Template for every Workspace into Mailpit (Docker) and checks each arrived. CI runs the same check (`pnpm --filter @livery/reference-app smoke`) against a Mailpit service container. Without Docker, `pnpm vitest run --project reference-app` runs the same scenario against a local SMTP server.
- `pnpm --filter @livery/site dev`: builds liverymail.com (`apps/site`) to `apps/site/dist` and serves it on http://localhost:4321, rebuilding on change; `build` only writes it. `pnpm vitest run --project site` checks the built pages, their Markdown twins, llms.txt and the sitemap.

## Where things live

File-by-file map, with the ADR behind each module: `docs/architecture.md`. Look a file up there before searching.

- `packages/contract`: every Zod schema and route. New endpoints start here, in `API_ROUTES` (`src/routes.ts`), which types the editor's `hc` client.
- `apps/api/src`: the API. `app.ts` wires `routes/`, `db/` holds the client, RLS scopes and schema, and `publish.ts` is the publish pipeline.
- `packages/render`: the only place Liquid runs. `packages/compile`: Layout, Slots and Body designs → bundle (server-only).
- `apps/editor/src`: the dashboard, where everyone edits their emails, with `designer/` (the body designer). Smoke tests: `apps/editor/e2e`.
- `packages/sdk` (`liverymail`), `packages/cli` (`livery`), `packages/mcp`, `packages/send-*`: the developer packages; `docs/developers.md` gathers their features.
- `apps/render-server` (docs: `docs/render-api.md`), `apps/reference-app` (Stayline, the demo), `apps/readme-examples` (every README code block as a tested `// #region readme`; change both together).
- Tests: Seam 1 `apps/api/test/harness.ts` and Seam 2 `packages/sdk/test/fake-bundle-server.ts`. Test through these seams only; code outside a request is tested at its own entry point (ADR 0030). When golden files in `apps/api/test/golden/` move, read the diff, then `pnpm vitest run --project api golden -u`.

## Rules `pnpm check` enforces

Query through `withWorkspace()`, or `withAccount()` for an Account's own rows, `withPerson()` for a person's notifications and `asOperator()` for the plan script's writes (Better Auth alone uses `authAdapter()`); create every table with `pgTable.withRLS` and its policy, `workspaceIsolation`, `accountIsolation` or `personIsolation` (`row-level-security.test.ts` fails on a table without one); write `as const` unions where an `enum` might go; name things with `GLOSSARY.md` terms (`glossary-allowlist.txt` lists deliberate exceptions). Decisions behind these live in `docs/adr/`.

## Agent skills

### Issue tracker

GitHub Issues on AndrewKuktenko/livery (gh CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root `GLOSSARY.md` + `docs/adr/`. See `docs/agents/domain.md`.
