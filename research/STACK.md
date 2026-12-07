# Livery: Stack Research

As of 2026-11-05. This file challenges and firms up the provisional stack in `../DECISIONS.md` (Q23 and related decisions).

> **Since v3, Groups and Tenants are gone** (`../docs/adr/0069-a-workspace-is-the-only-level-and-locks-go-with-the-levels.md`): each of a platform's clients is a Workspace of its Account. Where this research says tenant, read it as a Workspace; where it says group or level, as the v1–v2 model. SES's own "tenant management" is an AWS feature, which Livery doesn't use.

**How it was checked:**
- Versions and release dates come from the npm registry, GitHub releases and the projects' own docs, all read on 2026-11-05.
- "(vendor)" marks a benchmark or claim made by the project or company itself.
- "UNVERIFIED" marks something we could not confirm from a primary source.

**The goals, in priority order:** (1) easy for AI coding agents to work in, (2) fast at runtime and in the dev loop, (3) modern but production-ready, with no pre-1.0 dependency on the critical path unless the reason is stated.

---

## 1. Recommendation

| Layer | Pick | Version (2026-11-05) | Why, in one line |
| --- | --- | --- | --- |
| Runtime | **Node.js 26 LTS** | 26.13.0 "Lithium" (Active LTS since 2026-10-28) | Customers run the SDK on Node anyway. Native TS stripping is stable. Bun 1.4 is a 2-month-old Rust rewrite. |
| Package manager | **pnpm workspaces** | 12.16.1 | Strict by default, catalogs, supply-chain defaults (1-day `minimumReleaseAge`). The most familiar monorepo layout for agents. |
| Monorepo orchestration | **None at first** (pnpm `-r`/`--filter` + `tsc -b`); add **Turborepo** when CI gets slow | Turborepo 2.11.10 | About 6 packages and a native compiler don't need a task graph yet. Fewer config layers. |
| Language | **TypeScript 7 (native)** | 7.0.2 (stable since 2026-07-08) | ~8–12x faster type checks (vendor). Declaration emit and `--build` work. |
| Lint / format | **Oxlint + oxlint-tsgolint** (type-aware) and **Prettier** | oxlint 1.91.0, tsgolint 7.0.x, Prettier 3.9.10 | typescript-eslint doesn't support TS 7. Oxlint's type-aware rules are stable and built on TS 7. Prettier is stable and well known. |
| API framework | **Hono** on `@hono/node-server` | hono 4.13.16, node-server 2.1.6 | Web-standard Request/Response, in-memory `app.request()` tests, ~103M downloads a week, llms.txt. |
| Validation | **Zod 4** (`zod/mini` inside the SDK) | 4.6.7 | Best known to models. Native `z.toJSONSchema()`. Used by the MCP SDK and the OpenAPI layer. |
| API contract | **REST + OpenAPI 3.1 from `@hono/zod-openapi`**; typed `hc` client for the editor; no tRPC | @hono/zod-openapi 1.6.3 | Public SDK and Render API consumers need a real REST contract with ETag/304. One Zod schema drives the types, validation and the spec. |
| Database | **Postgres 17 on Fly Managed Postgres** (Basic) | MPG Basic $38/mo | Same private network as the app. Matches the business plan's cost line. |
| ORM / migrations | **Drizzle ORM 1.0 RC + drizzle-kit** (exact pin) | drizzle-orm 1.0.0-rc.5 (stable is 0.45.4) | TS schema, SQL-shaped queries, RLS policies in the schema, a PGlite driver. The docs now install `@rc`. |
| Multi-tenancy | **App-level scoping plus Postgres RLS as a backstop**, keyed on `workspace_id` | Postgres 17 | One `withWorkspace()` helper sets `set_config(..., true)` in each transaction. RLS catches the query an agent forgot to scope. |
| Auth | **Better Auth** (organization, api-key, sso later, mcp) | 1.7.18 | Free, self-hosted in our Postgres, Drizzle adapter. Its MCP plugin implements the 2026-07-28 MCP auth profile. |
| Embedded-editor tokens (Q19) | **`jose` JWT verification** of tokens the platform signs | not checked | Not an auth-provider feature. It's ~50 lines of our own code. |
| Editor frontend | **React 19 + Vite 8 SPA**, TanStack Router + Query, React Hook Form, shadcn/ui + Tailwind 4 | React 19.3.1, Vite 8.3.6, Router 1.170.46, Query 5.106.1, RHF 7.91.0, Tailwind 4.3.4 | Embedded in iframes, no SSR needed. Vite 8 runs on Rolldown 1.x. Next.js and Start add server magic we don't use. |
| Email markup | **Keep MJML, on v5** | mjml 5.4.1 (5.0 GA 2026-04-16) | Outlook-safe output is still needed until at least 2029. React Email and Maizzle don't fit layouts the people in each Workspace edit. |
| Drag-and-drop (v2) | **Defer.** Candidates: GrapesJS + grapesjs-mjml, or our own block JSON → MJML | GrapesJS 0.23.9 (pre-1.0) | No open-source block editor is both 1.0 and on MJML 5 today. |
| Template engine | **LiquidJS, hardened** (publish-time allowlist, limits, signed bundles) | 10.30.1 | Still the best sandboxed option. 2026 brought a CVSS 10 RCE and 17 more advisories, so hardening is mandatory. |
| SDK packaging | **`tsc -b` (TS 7) emitting ESM-only + `.d.ts`**, checked by publint and attw | publint 0.3.25, attw 0.18.5 | No bundler needed for a 1-dependency SDK. tsdown is still 0.x and tsup is unmaintained. `require(esm)` is stable. |
| MCP server | **MCP TS SDK v2** (`@modelcontextprotocol/server`): stdio in the CLI (v1), Streamable HTTP plus Better Auth `mcp()` (v1.1) | 2.4.0; spec 2026-07-28 | The v2 SDK targets the stateless 2026-07-28 spec, which uses CIMD and deprecates DCR. |
| Jobs / queues | **pg-boss** | 12.38.1 | Postgres only, enqueues inside your own transaction, has cron. No Redis and no SaaS. |
| Object storage | **Cloudflare R2** via `@aws-sdk/client-s3` | client-s3 3.1162.0 | $0.015/GB, zero egress. Set checksums to `WHEN_REQUIRED`. |
| Hosting | **Fly.io**, single region (`iad`) | — | Long-running API plus worker, private network to MPG, about $57/mo at launch. |
| Email sending | **SES v2**; adapters for Nodemailer (SMTP) and plain-`fetch` Mailgun | client-sesv2 3.1162.0, nodemailer 10.3.1 | SES's tenant management (per-tenant reputation and auto-pause) was the 2026-11-05 proposal for Q31; Livery pauses an Account's built-in sending on bounces and complaints itself (ADR 0059). |
| Billing | **Stripe Billing**: a graduated tiered licensed price for tenants, and a Billing Meter for managed emails | stripe 23.1.0, API `2026-10-28.endive` | The tenant pricing fits one price. Stripe now steers new usage billing to Metronome (see risks). |
| Observability | **Sentry** (`@sentry/node` v11), free Developer plan; JSON logs to stdout | 11.11.0 | One SDK covers errors and spans. Data collection must be locked down so it never captures recipient data. |
| Testing | **Vitest 5**; **PGlite** for fast in-process Postgres plus a **Testcontainers** `postgres:17` lane in CI; **Playwright** for a few editor E2E tests and MCP screenshots | Vitest 5.1.0, PGlite 0.5.15, Testcontainers 12.2.1, Playwright 1.64.1 | Both test seams run without network or Docker by default. CI also checks against the real prod major. |
| CI | **GitHub Actions** with `actions/setup-node@v7` (`cache: pnpm`) and `pnpm/action-setup@v6` | setup-node 7.1.0, action-setup 6.1.1 | Linux runners at $0.006/min after the 2026 price cut. Testcontainers works on hosted runners. |

## 2. What changes vs DECISIONS.md

Most of the provisional stack holds. These are the changes and additions, ordered by impact.

1. **Liquid becomes a security boundary (new requirement; affects Q8, Q14 and Q15).**
   - The problem: tenant-written slot copy is Liquid, and the SDK runs it inside the customer's process. LiquidJS had a critical RCE "with crafted templates" in 2026 (CVE-2026-45618, CVSS 10.0, affects ≤10.25.7) and 17 more advisories, mostly bypasses of its DoS limits and `ownPropertyOnly`.
   - Its docs say the limits are "cooperative safeguards, not strict runtime isolation."
   - The fix has three parts:
     - (a) At publish time, parse every slot and reject any tag or filter not on an allowlist.
     - (b) Turn on `parseLimit`, `renderLimit` and `memoryLimit` (they default to `Infinity`), and disable `include`/`render`/`layout`.
     - (c) **Sign bundles** (Ed25519). The SDK runs only templates that passed our server-side checks.
   - Section 3.10 has the details.
2. **The API contract is OpenAPI-first REST with Hono and `@hono/zod-openapi` (settles "Hono or Fastify" in Q23).**
   - tRPC is out: its OpenAPI support is alpha. ts-rest is out: archived 2026-10-26.
   - oRPC is a credible runner-up. The ETag/304 polling endpoint and the public Render API read more naturally as plain REST routes.
3. **MCP targets spec 2026-07-28 and SDK v2 (refines Q43 and Q44).**
   - That spec is stateless: no `initialize` handshake and no session ID. It deprecates Dynamic Client Registration in favor of Client ID Metadata Documents.
   - The v1.1 remote server's OAuth 2.1 authorization server is **Better Auth's `mcp()` plugin**, not a separate vendor.
4. **Fly.io is chosen over Render (settles Q23's "Fly or Render"), and Postgres is Fly MPG.** MPG's GA status and its lack of in-place major upgrades are flagged as risks, with PlanetScale Postgres as the fallback.
5. **MJML 5 instead of 4.** MJML 5 has been stable since 2026-04-16. It minifies output by default, and its CSS minifier can throw on template syntax inside styles. Protect Liquid markers before compiling and keep golden tests (this extends the existing "Liquid tags break during MJML compilation" risk).
6. **Billing shape (implements Q21).**
   - Platform plan: one **graduated tiered licensed price**. The first tier is up to 25 tenants at a $249 flat amount, then $4 per tenant up to 250, then $2.50. The quantity is the number of active tenants, set by a monthly job.
   - Managed sending: a sum meter priced per 1,000 emails.
   - Stripe's docs now label Billing Meters "Not Recommended" for new integrations. Keep our own usage ledger in Postgres so the billing backend can change.
7. **The SDK ships ESM-only** with `engines: node >=20.19`, so CommonJS apps like the Sails reference can `require()` it. If discovery calls turn up Node 18 customers, add a CJS build.
8. **New package boundary.** One shared `@livery/render` package (LiquidJS setup, filters, fallback chain) is used by the SDK, the Render API and the editor's live preview. Preview then always matches what is sent.
9. **Sentry v11's new default `dataCollection` captures cookies and HTTP bodies.** On `/send` and `/render` that would put recipient data on Sentry's servers and break the promise in the Summary. Lock it down explicitly.

**Cost impact against `business/BUSINESS_PLAN.md`:** none at launch. Fly is about $57/mo against $58 budgeted (§3.15). Sentry's free plan undercuts the $40 tooling line. Better Auth is free. The one new cost is a screenshot worker with headless Chromium for MCP previews, which may need a 2GB machine (about $13/mo).

---

## 3. Per-layer analysis

### 3.1 Runtime

| Option | Status on 2026-11-05 | Verdict |
| --- | --- | --- |
| **Node.js 26** | Active LTS since 26.13.0 (2026-10-28); maintenance from 2027-10-20, EOL 2029-04-30 ([release](https://github.com/nodejs/node/releases/tag/v26.13.0), [schedule](https://raw.githubusercontent.com/nodejs/Release/main/schedule.json)) | **Pick** |
| Node.js 24 | Maintenance LTS, EOL 2028-04-30 | Fine as an SDK test target |
| Bun 1.4.4 | 1.4.0 (2026-08-20) was the Zig→Rust rewrite. Bun says it is "not 100% compatible with Node.js yet." ([blog](https://bun.com/blog/bun-v1.4)) Startup of 5.1 ms on Linux (vendor). Anthropic acquired Bun in Dec 2025, and it stays MIT ([Anthropic](https://www.anthropic.com/news/anthropic-acquires-bun-as-claude-code-reaches-usd1b-milestone), [Bun](https://bun.com/blog/bun-joins-anthropic)). | Too new on the critical path |
| Deno 2.9.8 | Node 26 compat target, reads pnpm workspaces ([blog](https://deno.com/blog/v2.9)) | No advantage for a Node-first SDK |

**Why Node:**
- The SDK runs inside customers' Node processes, so tests must run on Node no matter what the server uses.
- One runtime across server, SDK, CLI and tests removes a whole class of "works in Bun, fails in Node" bugs that agents can't see.
- **Native TypeScript works:** type stripping is stable and unflagged since v24.12/v25.2 ([Node docs](https://nodejs.org/api/typescript.html)). An agent can run `node src/main.ts` with no tsx or ts-node.
  - Limits: no enums, no namespaces with runtime code, no parameter properties, and type-only imports need `import type`. Enforce these with `erasableSyntaxOnly` and `verbatimModuleSyntax` in tsconfig.
  - Node refuses `.ts` files under `node_modules`. pnpm workspace packages are symlinks that resolve to their real paths, which should be fine. UNVERIFIED for our layout: confirm on day 1. If it fails, point the `exports` of internal packages at built JS.

**Node's release model is changing.** From Node 27, there will be one major a year, every release becomes LTS, and there's a new Alpha channel ([announcement](https://nodejs.org/en/blog/announcements/evolving-the-nodejs-release-schedule)). The blog says the schedule is "not final." Library authors are asked to test against Alpha, so add a non-blocking CI lane on `27-alpha` for the SDK.

### 3.2 Package manager and monorepo tooling

**pnpm 12.16.1** (2026-10-27).
- pnpm 11 made `minimumReleaseAge` default to 1 day, and turned on `blockExoticSubdeps` and `strictDepBuilds`, all useful supply-chain defaults. It moved settings into `pnpm-workspace.yaml` ([pnpm 11](https://pnpm.io/blog/releases/11.0)).
- pnpm 12 made lockfiles deterministic for dependency cycles and warns on unknown settings ([v12.0.0](https://github.com/pnpm/pnpm/releases/tag/v12.0.0)).
- Catalogs keep one version of each shared dependency (zod, liquidjs, hono) across packages ([settings](https://pnpm.io/settings/dependency-resolution)).
- Bun workspaces are skipped because of the runtime decision.

**Orchestration:**
- **Turborepo 2.11.10** is Rust-based and has a 2-year support policy per major ([support policy](https://turbo.build/docs/getting-started/support-policy)).
- **Nx 24.0.4** has agent-oriented migrations, but 35 executors were removed in 24.0 and it brings more concepts ([Nx 24](https://nx.dev/blog/nx-24-release)).
- **Recommendation: start with neither.** Use root scripts with `pnpm -r --parallel` and `tsc -b`. With TS 7's multi-threaded `--build`, typechecking ~6 packages takes seconds. Every config layer is another file an agent has to read.
- Add Turborepo (a single `turbo.json`) when CI takes more than about 3 minutes or a cache would clearly pay off. This is a judgment call; no source settles it.

### 3.3 Language and tooling

- **TypeScript 7.0.2** is stable and npm `latest` since 2026-07-08. It is the Go-native compiler ([announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)).
  - Vendor numbers: vscode type check 125.7 s → 10.6 s (11.9x); sentry 8.9x; playwright 8.7x.
  - What's present: declaration emit, `--build`, `--watch`.
  - What's missing: no programmatic API in 7.0 (a new one is due in 7.1; 7.1.0-beta shipped 2026-10-20), and no language-service plugins.
  - `@typescript/typescript6` supplies `tsc6` and the old API for any tool that still needs it.
  - 7.0 defaults to `strict: true`, `module: esnext`, `types: []`.
  - TS 6.0.3 is the last JS-based compiler ([6.0](https://devblogs.microsoft.com/typescript/announcing-typescript-6-0/)).
- **Lint:**
  - typescript-eslint 8.72.1 peers on `typescript <6.1.0`, so it can't type-check against TS 7. The TS 7 support issue is closed ([issue #12518](https://github.com/typescript-eslint/typescript-eslint/issues/12518); "not planned" per our research agent, UNVERIFIED beyond the issue).
  - **Oxlint 1.91.0** with type-aware linting through `oxlint-tsgolint`, stable since 2026-07-22. It is built on TS 7.0.2 and covers 59 of typescript-eslint's 61 type-aware rules ([blog](https://oxc.rs/blog/2026-07-22-type-aware-linting-stable)). It is 12–18x faster than ESLint with typescript-eslint (vendor).
  - The rule that matters most for Livery is `no-floating-promises`: a dropped promise in the send path can silently lose an email.
  - Biome 2.6.5 runs its own type inference. Its `noFloatingPromises` is still nursery, and Biome itself estimated it catches about 75% of what typescript-eslint does (vendor) ([rule](https://biomejs.dev/linter/rules/no-floating-promises/)). So Biome is rejected as the linter.
- **Format:** **Prettier 3.9.10**. Oxfmt 0.76 is beta and pre-1.0. It claims 100% of Prettier's JS/TS conformance tests (vendor) ([beta post](https://oxc.rs/blog/2026-02-24-oxfmt-beta)), so switching once it reaches 1.0 should be a no-op.
- **Ownership:** VoidZero (Vite, Vitest, Rolldown, Oxc) joined Cloudflare on 2026-06-04, and the projects stay MIT ([post](https://voidzero.dev/posts/voidzero-cloudflare)). That concentrates a lot of the toolchain in one company. Acceptable, but worth knowing.
- **tsconfig baseline:**
  - `strict`, `noUncheckedIndexedAccess`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `module: nodenext`.
  - `isolatedDeclarations` in published packages, so `.d.ts` files can be generated per file and the public API's types are always written out explicitly.

### 3.4 API framework

| Option | Version | For | Against |
| --- | --- | --- | --- |
| **Hono** | 4.13.16; v5.0.0-rc.1 (2026-10-10) on `next` | Web-standard `fetch` handler. `app.request()` runs requests in memory with no port ([testing](https://hono.dev/docs/guides/testing)). Typed `hc` client with no codegen ([RPC](https://hono.dev/docs/guides/rpc)). The same app can later move to Workers if needed. Has llms.txt. | v5 is close, and its release notes are empty, so the breaking changes are UNVERIFIED. The docs warn that `hc` slows the IDE as routes grow. |
| Fastify | 5.12.8; 6.0 alpha | Mature on Node; `inject()` testing; official Zod type provider 1.0.3 ([type providers](https://fastify.dev/docs/latest/Reference/Type-Providers/)) | Plugin encapsulation is "magic": provider types don't carry across plugins, so you call `withTypeProvider` again in each scope. |
| Elysia | 1.4.31; 2.0 rc.3 | Fast on Bun (vendor, 2023 numbers) | Bun-first. The Node adapter moved packages and has no stability statement ([Node integration](https://elysiajs.com/integrations/node)). A major release is imminent. |

**Pick: Hono 4.x.** It wins on testability (seam 1 is `app.request()`), on how small the mental model is, and on portability. Upgrade to v5 once it's GA with migration notes, which will be early in a 6-month build.

`@hono/node-server` 2.x (2.0 shipped 2026-04-21) has the same API as 1.x and claims up to 2.3x 1.x throughput on body parsing (vendor) ([v2.0.0](https://github.com/honojs/node-server/releases/tag/v2.0.0)). Raw framework throughput won't be Livery's bottleneck: the hot path is the SDK rendering locally, which never touches the API.

### 3.5 API contract and validation

**Validators:**
- **Zod 4.6.7** (4.0 shipped 2025-07-09).
  - Vendor numbers: object parsing 6.5x faster than Zod 3; type instantiations down from ~25k to ~175 ([v4](https://zod.dev/v4)).
  - `z.toJSONSchema()` targets draft-2020-12 and openapi-3.0 ([JSON Schema](https://zod.dev/json-schema)).
  - `zod/mini` is 1.88 kB gzipped, which suits the SDK if it validates bundles.
- Valibot 1.5.0 and ArkType 2.2.9 are good, but Zod is used far more (~452M downloads a week vs ~32M and ~2.8M). The MCP server SDK v2 depends on `zod ^4.2` (npm), and `@hono/zod-openapi` 1.6.3 peers on `zod ^4`.
- Standard Schema 1.1 ([spec](https://standardschema.dev/)) keeps a later swap possible.

**Contract options:**

| Option | Status | Verdict |
| --- | --- | --- |
| **`@hono/zod-openapi`** | 1.6.3, ~4.3M downloads a week | **Pick.** `createRoute()` declares method, path, params, headers and responses (including 304) with Zod. Handlers are type-checked against them, and `/openapi.json` is generated. |
| oRPC | 1.16.1 (stable since 2025-04), contract-first, generates OpenAPI 3.2 → 3.0/3.1 ([docs](https://orpc.dev/docs/openapi/openapi-specification)) | Runner-up. RPC-first ergonomics fit internal APIs better than a public REST surface. 2.0 is in beta. |
| tRPC 11.24 | OpenAPI support is `@trpc/openapi` **alpha** ([docs](https://trpc.io/docs/openapi)) | Rejected: Render API consumers need a stable spec. |
| ts-rest | Repo archived 2026-10-26 | Rejected. |
| hono-openapi | 1.5.0; its README says "still in development" ([repo](https://github.com/rhinobase/hono-openapi)) | Rejected for stability. |

**How the contract is shared:**
- `packages/contract` exports the Zod schemas and route definitions.
- The API implements them.
- The editor uses `hc<AppType>`.
- The SDK imports **types only** from the contract (zero runtime cost) and makes 2–3 hand-written `fetch` calls: get bundle with `If-None-Match`, `POST /send`, report fallback.
- Non-Node platforms get `openapi.json` plus curl examples.

**Client generation for other languages: defer.**
- Hey API `@hey-api/openapi-ts` is 0.99.0 and says "pin an exact version" ([docs](https://heyapi.dev/openapi-ts/get-started)).
- Stainless has stopped taking new customers after joining Anthropic ([post](https://www.stainless.com/blog/stainless-is-joining-anthropic)).
- Speakeasy's SDK pricing is UNVERIFIED.

### 3.6 Database host

| Option | Price at launch | Notes |
| --- | --- | --- |
| **Fly Managed Postgres, Basic** | $38/mo (shared-2x, 1 GB), storage $0.28/GB-month from 10 GB ([docs](https://fly.io/docs/mpg/)) | Same private network and region as the app. HA, backups and PgBouncer included. **Risks:** GA status isn't stated; PG 16/17 only; no in-place major upgrade; an "MPG v2" re-architecture has been in beta since 2026-06 ([changelog](https://fly.io/changelog/managed-postgres-v2-toronto.md)). |
| PlanetScale Postgres | PS-5 single node $5/mo, 3-node HA $15 ([pricing](https://planetscale.com/pricing)); GA 2025-09-22 ([blog](https://planetscale.com/blog/planetscale-for-postgres-is-generally-available)) | Cheapest HA, GA. Runs on AWS, so every query crosses the public internet from Fly (us-east-1 ↔ iad latency UNVERIFIED). **Fallback pick.** |
| Neon | Launch $0.106/CU-hour, no minimum. Scale-to-zero cold start is "a few hundred milliseconds" ([pricing](https://neon.com/pricing), [scale-to-zero](https://neon.com/docs/introduction/scale-to-zero)) | Branching is useful. Cold starts hurt API latency unless turned off. Also external to Fly. |
| Supabase | Pro $25/mo ([pricing](https://supabase.com/pricing)) | Bundles auth, storage and so on that we don't use. External. |

**Pick: Fly MPG Basic, Postgres 17.**
- It keeps fixed costs as budgeted and the latency inside Fly's network.
- The SDK hot path never hits the database: bundles are cached in the SDK, and a 304 check costs one indexed lookup.
- Re-check MPG v2 before launch. If it is still non-GA, or major upgrades are still impossible, switch to PlanetScale HA ($15) in AWS `us-east-1`, next to SES.

**Driver: `pg` (node-postgres) 8.23.1.**
- ~94M downloads a week, and Drizzle's default.
- postgres.js 4.0.0 is a one-week-old rewrite ([release](https://github.com/porsager/postgres/releases/tag/v4.0.0)), and its compatibility with Drizzle is UNVERIFIED.

### 3.7 ORM and migrations

| Option | Status | Verdict |
| --- | --- | --- |
| **Drizzle ORM** | Stable 0.45.4 (2026-10-08); **1.0.0-rc.5** (2026-10-21). The official getting-started page now installs `drizzle-orm@rc` and `drizzle-kit@rc` ([docs](https://orm.drizzle.team/docs/get-started-postgresql)). ~47M downloads a week. RLS (`pgPolicy`, `.enableRLS()`) since 0.36 ([RLS docs](https://orm.drizzle.team/docs/rls)). PGlite driver ([docs](https://orm.drizzle.team/docs/connect-pglite)). Has llms.txt. | **Pick, on the 1.0 RC with an exact pin.** |
| Prisma ORM 7 | 7.10.1 stable. Rust-free TS client, ~3x faster queries (vendor) ([7.0](https://www.prisma.io/blog/announcing-prisma-orm-7-0-0)) | Separate schema language plus a generate step, which is more indirection for agents. Prisma 8 ("Prisma Next") is a rewrite at RC 30 with breaking changes, and the `prisma` CLI's npm `latest` already points at it ([release status](https://www.prisma.io/docs/orm/release-status)). Churn risk. |
| Kysely | 0.29.8 (0.x) | Excellent typed SQL, but no schema or migration story of its own. Better Auth can use it internally, but we don't need to. |

**Why the Drizzle RC, against our own pre-1.0 rule:**
- Drizzle is pre-1.0 whichever line we pick: 0.45 is also 0.x.
- The docs and llms.txt that agents will read now describe v1.
- v1 changes relational-query semantics (an `undefined` in a relational `where` clause now throws) and the migration snapshot format ([rc.5](https://github.com/drizzle-team/drizzle-orm/releases/tag/v1.0.0-rc.5)). Starting on 0.45 would mean a migration in the middle of the build.

**Mitigation:**
- Pin an exact version.
- Prefer the SQL-shaped core API (`select`/`insert`/`update`) over relational queries for anything complex.
- Commit generated SQL migrations (`drizzle-kit generate`) and review them as code.
- Never use `push` against shared databases.

### 3.8 Multi-tenancy isolation

**Recommendation: app-level scoping first, plus RLS as a backstop. Don't rely on either one alone.**

- **The scope is `workspace_id`,** on every tenant-owned table. RLS works at the workspace level; an Embed editor's session names one Workspace (ADR 0068). (v1–v2 narrowed a Workspace to one tenant in app code.)
- **One helper.** `withWorkspace(db, workspaceId, fn)` opens a transaction, runs `select set_config('app.workspace_id', $1, true)`, and then runs `fn`.
  - Because `is_local=true`, the setting "will only apply during the current transaction" ([Postgres docs](https://www.postgresql.org/docs/current/functions-admin.html)).
  - That makes it safe under PgBouncer transaction pooling, which never supports session-level `SET` ([PgBouncer](https://www.pgbouncer.org/features.html)). The safety claim is our inference, consistent with the AWS guidance below.
  - Drizzle has no built-in API for this. Its docs show this same hand-written wrapper ([RLS docs](https://orm.drizzle.team/docs/rls)).
- **The policy:** `using (workspace_id = (select current_setting('app.workspace_id')::uuid))`.
  - Wrapping the function in `(select …)` evaluates it once per statement.
  - Index `workspace_id` as the leading column.
  - Avoid joins in policies ([Supabase RLS performance](https://supabase.com/docs/guides/database/postgres/row-level-security-performance)).
- **Roles.** The app connects as a role that **neither owns the tables nor has BYPASSRLS**. Owners and BYPASSRLS roles skip policies unless the table uses `FORCE ROW LEVEL SECURITY` ([Postgres RLS](https://www.postgresql.org/docs/current/ddl-rowsecurity.html), [AWS guide](https://aws.amazon.com/blogs/database/multi-tenant-data-isolation-with-postgresql-row-level-security/)). Migrations and pg-boss run as the owner.
- **A guard test agents can't skip.** One Vitest test queries `pg_class`/`pg_policies` and fails if any table with a `workspace_id` column lacks RLS and a policy.
- **Known gaps.** Foreign key and unique checks ignore RLS (Postgres docs). Cross-workspace uniqueness, for example on tenant slugs, must include `workspace_id` in the key.

### 3.9 Auth

| Option | Cost for Livery | Fit |
| --- | --- | --- |
| **Better Auth 1.7.18** | $0, self-hosted, in our own Postgres | **Pick.** Pin versions exactly: releases come almost daily, and 1.8 beta has breaking OAuth changes ([releases](https://github.com/better-auth/better-auth/releases)). |
| Clerk | 50k monthly retained users and 100 monthly retained orgs free; SSO $75/mo per connection after the first ([pricing](https://clerk.com/pricing)) (vendor) | Good, but adds an external dependency in the login path, and costs scale with tenants. |
| WorkOS | AuthKit free to 1M MAU; SSO $125 per connection ([pricing](https://workos.com/pricing)) (vendor); acts as the MCP authorization server ([docs](https://workos.com/docs/authkit/mcp)) | Best-in-class enterprise SSO. Worth reconsidering if enterprise SSO becomes a paid tier. |

**How Better Auth maps to Livery:**
- **The organization plugin is the workspace.** Rename the model to `workspace` through `schema.organization.modelName`, which keeps the glossary intact ([organization docs](https://www.better-auth.com/docs/plugins/organization)). Roles come from `createAccessControl`.
- **`@better-auth/api-key`** handles SDK and CLI keys: prefixes, per-key rate limits, organization-owned keys ([docs](https://www.better-auth.com/docs/plugins/api-key)). Its docs don't say whether keys are hashed at rest. UNVERIFIED, so confirm, or store only SHA-256 hashes yourself.
- **`@better-auth/sso`** adds SAML and OIDC later, with organization linking and DNS domain verification ([docs](https://www.better-auth.com/docs/plugins/sso)).
- **`@better-auth/mcp` (v1.1)** targets the MCP 2026-07-28 auth profile: OAuth 2.1, PKCE S256, RFC 9728, CIMD. DCR is never turned on implicitly ([docs](https://www.better-auth.com/docs/plugins/mcp)). It replaces `oauthProvider()` and requires the JWT plugin.
- **Embedded-editor tokens (Q19)** are not a login. The platform signs a short-lived JWT with a key we issue (workspace, role, expiry), and the API verifies it with `jose`. Keep this separate from Better Auth sessions.
- **Ecosystem note:** Auth.js has been maintained by the Better Auth team since 2025-09 ([post](https://www.better-auth.com/blog/authjs-joins-better-auth)), which reduces bus-factor concerns.

### 3.10 Template engine (LiquidJS) and hardening

- **LiquidJS 10.30.1** (2026-10-28), MIT. Ships ESM, CJS and browser builds, and bundles its types ([releases](https://github.com/harttle/liquidjs/releases)).
- `engine.parse()` once per bundle version, then `render()`, avoids re-parsing on every send. Cache parsed templates keyed by version hash. Note that the built-in `cache` option is off by default ([options source](https://raw.githubusercontent.com/harttle/liquidjs/master/src/liquid-options.ts)).
- **Security posture:**
  - Advisory GHSA-gf2q-c269-pqgc, CVE-2026-45618: RCE "with crafted templates," CVSS 10.0, affects ≤10.25.7, published 2026-05-24 ([advisory](https://github.com/harttle/liquidjs/security/advisories/GHSA-gf2q-c269-pqgc)).
  - The 2026 advisories also include many bypasses of `memoryLimit`, `renderLimit` and `ownPropertyOnly`, the latest affecting ≤10.27.1 ([advisories](https://github.com/harttle/liquidjs/security-advisories)).
  - The docs call the limits "cooperative safeguards" and recommend isolating untrusted templates ([security model](https://liquidjs.com/tutorials/security-model)).
- **The hardening plan**, all in `@livery/render` and the publish pipeline:
  1. **Publish-time allowlist.** Parse every slot. Allow only output tags, `if`/`elsif`/`else`/`unless`, `for` (with a `limit`), `case` and a fixed list of filters. Reject `include`, `render`, `layout`, custom tags, unknown filters, and templates over a size cap. Every template passes through publish, so this runs on our servers, not the customer's.
  2. **Engine options in the SDK:** `ownPropertyOnly: true`, `strictFilters: true`, finite `parseLimit`, `renderLimit` and `memoryLimit`, and a file system that throws. No custom Drops: they bypass `ownPropertyOnly`.
  3. **Signed bundles.** The publish pipeline signs each bundle manifest with Ed25519, and the SDK verifies it with a pinned public key before loading. A compromised bucket or CDN then can't inject templates. This adds only microseconds per poll, not per send.
  4. **Dependency floor:** the SDK depends on `liquidjs` `^10.30.1`, and Renovate/Dependabot watches advisories.
  5. **Never block a send (Q15).** Any render exception or limit error falls back to the default (v1–v2: tenant → group → default). A worker-thread isolation mode is an option for paranoid customers, but not the default, because it adds latency.
- **Alternatives rejected:**
  - Handlebars 4.7.10: no sandbox model.
  - Eta 4.6: compiles to JavaScript, which is unsafe for untrusted templates.
  - Nunjucks: no release since 2023-04.

### 3.11 Email markup and the editor

**MJML**
- **MJML 5.4.1** (5.0.0 GA 2026-04-16) ([v5.0.0 notes](https://github.com/mjmlio/mjml/releases/tag/v5.0.0)):
  - html-minifier and js-beautify were replaced by htmlnano and cssnano, and output is **minified by default**.
  - `mj-include` is off unless `includePath` is set.
  - CI covers Node 20–24.
  - The notes warn: "A `CssSyntaxError` error will occur when applying CSS minification to files with some template syntax."
  - 5.1 and 5.2 swapped the beautifier twice over performance problems ([releases](https://github.com/mjmlio/mjml/releases)), so pin a minor version.
- **The pipeline:**
  1. Replace every Liquid span with an opaque token that is safe in CSS and HTML.
  2. Compile the MJML.
  3. Restore the Liquid spans.
  4. Verify the token count round-trips.
  5. Golden-file tests (`toMatchFileSnapshot`) cover every layout.
  - Run the compile in a pg-boss job or a worker thread. One large template takes hundreds of milliseconds: MRML's README times its "amario" sample at 606 ms on MJML (vendor).
- MJML 6.0.0-alpha.1 adds dark-mode attributes and a `support-outlook-classic` flag. Track it; don't use it yet.
- **MRML 6.0.1** (Rust/WASM) claims ~170x faster rendering (vendor; [repo](https://github.com/jdrouet/mrml)). It lacks `mj-style inline` and is a separate implementation, so its output could drift from MJML's. Not worth it while compiles happen only at publish.
- **Outlook still matters.** Microsoft says classic Outlook installations "will continue to be supported until at least 2029" ([Microsoft Learn](https://learn.microsoft.com/en-us/microsoft-365-apps/outlook/get-started/guide-product-availability)), and Office 2024 retires on 2029-10-09 ([lifecycle](https://learn.microsoft.com/en-us/lifecycle/products/office-2024)). Keep MSO-safe output.

**Alternatives to MJML**
- **React Email 6.11.6** (MIT):
  - Layouts would be JSX code, but Livery's layouts and themes are *data* that tenants edit.
  - React escapes `"` inside attributes, which breaks Liquid such as `{{ x | default: "y" }}` ([issue #1767](https://github.com/resend/react-email/issues/1767)).
  - Its open-source editor (`@react-email/editor` 1.7.20, TipTap 3) makes no Outlook or MSO claim and has no docs on merge tags ([docs](https://react.email/docs/editor/overview)).
  - Rejected for rendering. Its editor is worth watching for a v2 rich-text slot editor.
- **Maizzle 6.3.2** is a Vite and Vue build tool ([releases](https://github.com/maizzle/framework/releases)), not a runtime library. Rejected.

**Drag-and-drop (v2)**

| Option | Status | Note |
| --- | --- | --- |
| GrapesJS 0.23.9 (BSD-3) + grapesjs-mjml 1.0.8 | Pre-1.0. The plugin pins `mjml-browser ^4.18`, and 1.1.1-rc.1's MJML 5 support is UNVERIFIED ([repo](https://github.com/GrapesJS/mjml)) | Best open-source candidate |
| Unlayer | $250/mo for white-label ([pricing](https://unlayer.com/pricing)) | Per-export limits |
| Beefree SDK | $400/mo for 100 users ([pricing](https://developers.beefree.io/pricing-plans)) | Already rejected in Q20 |
| Easy Email 4.17.1 | Low activity since 2026-06 | Rejected |
| Email Builder JS 0.0.9 | Peers on React ≤18; stagnant | Rejected |
| Maily (TipTap) | Stable 0.3.7; 2.0 in beta | Watch |

Recommendation: decide at the v2 gate. The most durable design is a block JSON schema we own that compiles to MJML, with GrapesJS or a custom UI on top. That design depends on no vendor.

**Editor app**
- **React 19.3.1** ([blog](https://react.dev/blog/2026/09/09/react-19-3)) with the React Compiler 1.0 (stable since 2025-10). The Compiler removes most hand-written memoization, so there's less for agents to get wrong.
- **Vite 8.3.6** uses Rolldown as its only bundler ([Vite 8](https://vite.dev/blog/announcing-vite8)), on Rolldown 1.x, stable since 2026-05-07 ([Rolldown 1.0](https://voidzero.dev/posts/announcing-rolldown-1-0)).
- Next.js 16.4.5 and TanStack Start 1.0 (stable since 2026-10-13, [blog](https://tanstack.com/blog/tanstack-start-1-0)) add SSR and server-function magic that an iframe-embedded editor doesn't need. Start is also only 3 weeks old.
- **TanStack Router** with code-based routes (one `routes.ts` and no generated route tree), plus **TanStack Query** for server state.
- **React Hook Form 7.91** (v8 is beta) with the Zod resolver, for theme and slot forms.
- **shadcn/ui (CLI 4.23; Base UI is the default since July 2026) + Tailwind 4.3.4** ([changelog](https://ui.shadcn.com/docs/changelog)). Agents know the stack well, and the component code lives in our repo.
- **Zustand 5.0.16** only if draft state outgrows `useReducer`.
- **Live preview:**
  - Edits to slots render instantly in the browser with the same `@livery/render` LiquidJS code, against cached compiled HTML.
  - Theme and layout edits call `POST /preview`, debounced, which uses the real MJML pipeline. Preview then always equals the published output.
- **Embedding:** ship the editor as an iframe app on our domain, plus a ~1 kB `@livery/embed` loader that passes the platform-signed token. CSS is isolated, and there are no React version conflicts with the host.

### 3.12 SDK packaging

**Builder:**
- tsup 9.0.0's README says: "This project is not actively maintained anymore. Please consider using tsdown instead" ([repo](https://github.com/egoist/tsup)).
- tsdown 0.23.5 is still 0.x, with no 1.0 date ([guide](https://tsdown.dev/guide/)).
- **Pick: plain `tsc -b` emit (TS 7) with no bundler.** The SDK has one runtime dependency (liquidjs) and a handful of modules. Unbundled ESM loads fast and gives clear stack traces in customer error reports. It also adds no pre-1.0 tool to what we publish.
- Move to tsdown once it hits 1.0 if we need a CJS build or single-file CLI bundles.

**Module format:**
- `require(esm)` is unflagged since v20.19/v22.12 and "no longer experimental" since v25.4 ([Node modules](https://nodejs.org/api/modules.html)). CommonJS customers on any supported Node can `require('liverymail')`.
- Ship ESM-only with `engines: ">=20.19"` and test against Node 20.19, 22, 24 and 26.

**Checks:** run publint 0.3.25 and `@arethetypeswrong/cli` 0.18.5 in CI on every packed tarball.

**Edge compatibility:**
- The core `render()` is pure: no `node:` imports and no timers.
- `liverymail/node` adds the disk cache and polling loop.
- A `liverymail/edge` subpath can accept a KV-style cache adapter. LiquidJS has browser and ESM builds, so this works.
- Use `exports` conditions, not runtime sniffing.

**Speed:** load the bundle from the disk cache synchronously at startup, then refresh asynchronously. The first `render()` never waits on the network (Q15/Q16).

### 3.13 MCP server

- **Current spec: 2026-07-28** ([changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog)):
  - Stateless: no `initialize`, no `Mcp-Session-Id`, and each request carries its version and capabilities in `_meta`.
  - New required `server/discover` method; `Mcp-Method` and `Mcp-Name` headers are required.
  - Sampling, Roots and Logging are deprecated, and the old HTTP+SSE transport has a 12-month deprecation window.
- **Authorization** ([spec](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)):
  - OAuth 2.1, RFC 9728 Protected Resource Metadata (MUST), PKCE (MUST), RFC 8707 `resource` (MUST).
  - CIMD is SHOULD; **DCR is deprecated**.
  - stdio servers SHOULD read credentials from the environment, which matches Q43's API-key CLI.
- **SDK:** the v2 split packages `@modelcontextprotocol/server` and `/client` are at 2.4.0 (2.0.0 shipped 2026-07-27), with adapters for Node, Hono and others ([releases](https://github.com/modelcontextprotocol/typescript-sdk/releases)). v1 `@modelcontextprotocol/sdk` 1.32.2 is still maintained.
  - **Pick v2.** Its stateless model maps onto a plain Hono route, and Better Auth's `mcp()` plugin is built for it.
- **v1:** the `livery mcp` stdio server ships in the CLI and reads `LIVERY_API_KEY`. Tools follow Q42.
- **v1.1:** the same tool handlers are mounted at `/mcp` on the API via the Hono adapter, protected by `requireMcpAuth`.
- **Agent-facing hygiene:**
  - Tool input and output schemas come from the contract's Zod schemas.
  - Tenant-written content is returned inside clearly delimited data fields (Q41 and the prompt-injection risk).

### 3.14 Background jobs

| Option | Infra | Verdict |
| --- | --- | --- |
| **pg-boss 12.38.1** | Postgres only. SKIP LOCKED plus LISTEN/NOTIFY, cron, retries, a dead-letter queue, priority, debounce, and enqueue inside your own transaction via a Drizzle adapter ([repo](https://github.com/timgit/pg-boss)) | **Pick** |
| Graphile Worker 0.18.0 | Postgres; "up to 10,000 jobs/sec" (vendor) | Good, but 0.x |
| BullMQ 6.7.0 | Redis, or a Postgres backend that's about 3 months old ([docs](https://docs.bullmq.io/guide/postgresql)) | Extra infra, or too new |
| Inngest | SaaS; free tier 50k executions/mo ([pricing](https://www.inngest.com/pricing)) | An external dependency for something Postgres handles |
| Trigger.dev v4 | SaaS from $10/mo; self-hosting needs Redis and Docker ([pricing](https://trigger.dev/pricing)) | Same |

**Jobs Livery needs:** publish compile and checks, preview screenshots, SES event ingestion, the monthly tenant-count sync to Stripe, the daily usage push, alerts on SDK fallback events, and test-send rate limiting.

Transactional enqueue matters most here: "publish version N" and "compile job for N" commit together.

### 3.15 Hosting and object storage

**Fly.io** ([pricing](https://fly.io/docs/about/pricing/)):

| Item | Monthly cost |
| --- | --- |
| API: 2 × shared-cpu-1x, 1 GB | $13.40 |
| Worker: shared-cpu-1x, 512 MB | $3.69 |
| Managed Postgres Basic | $38 |
| Dedicated IPv4 | $2 |
| **Total** | **≈ $57** (budgeted: $58) |

- **Keep everything in one region.** Inter-region private networking has been billed since February 2026.
- **Don't autostop the API.** SDK polling keeps it warm anyway, and only Fly Proxy wakes machines. A worker with no services is never auto-started, so keep it always on ([autostop docs](https://fly.io/docs/launch/autostop-autostart/)).
- **Headless Chromium for MCP screenshots** may need a 2 GB machine (about $13.39/mo). Unbudgeted.

**Alternatives:**
- Railway: usage-based from $5/mo ([pricing](https://railway.com/pricing)).
- Render: $7 per 0.5 CPU, Postgres from $6 ([pricing](https://render.com/pricing)).
- Cloudflare Workers: $5/mo plus usage; Containers GA since 2026-04-13 ([pricing](https://developers.cloudflare.com/workers/platform/pricing/)). It's a different runtime model, and the MJML compile and long-running pg-boss worker fit it poorly. The Hono API could move there later if edge latency for bundle polling ever matters.

**R2** ([pricing](https://developers.cloudflare.com/r2/pricing/)):
- Standard storage $0.015/GB-month, Class A operations $4.50 per million, Class B $0.36 per million, zero egress, 10 GB free.
- Use it for images (Q24/Q34) and as the store for compiled, signed bundles. The API answers the ETag check and streams or redirects to R2.
- Use `@aws-sdk/client-s3` with `requestChecksumCalculation: "WHEN_REQUIRED"` and `responseChecksumValidation: "WHEN_REQUIRED"`. Default CRC checksums in the AWS SDK have broken R2 uploads since 3.729.0 ([R2 S3 compatibility](https://developers.cloudflare.com/r2/api/s3/api/)). Whether that is fully fixed is UNVERIFIED.

### 3.16 Email sending

- **SES pricing** ([pricing](https://aws.amazon.com/ses/pricing/)):
  - $0.10 per 1,000 emails.
  - **Tenant management** costs $0.005 per tenant per month plus $0.005 per 1,000 emails, which matches the business plan's $0.005 tenant fee line.
  - VDM is $0.07 per 1,000.
- **Tenant management** ([docs](https://docs.aws.amazon.com/ses/latest/dg/tenants.html)):
  - Sends carry `TenantName`.
  - Reputation is tracked per tenant, and reputation policies auto-pause a tenant without pausing the account.
  - Suppression lists can be per tenant, and events go to EventBridge.
  - The default limit is 10,000 tenants per region. The feature is SES v2 API only.
  - This is Q31 ("one bad customer can't hurt everyone") as a managed feature: map one SES tenant to one Livery workspace, or to each platform tenant with its own domain.
- **Packages:** `@aws-sdk/client-sesv2` 3.1162.0.
- **Adapters:**
  - `@liverymail/send-smtp` uses Nodemailer 10.3.1 as a peer dependency.
  - `@liverymail/send-mailgun` calls Mailgun's HTTP API with plain `fetch`, avoiding the `mailgun.js` dependency.
  - Both are separate packages, so the core SDK stays dependency-light.

### 3.17 Billing

- **Versions:** stripe-node 23.1.0, API version `2026-10-28.endive` ([upgrades](https://docs.stripe.com/upgrades)).
- **Fees:** Stripe Billing is 0.7%. Tax Basic is 0.5% per transaction ([billing pricing](https://stripe.com/billing/pricing), [tax pricing](https://stripe.com/tax/pricing)).
- **Platform plan:** one recurring licensed price with `tiers_mode=graduated`:
  - Tier 1, `up_to=25`: `flat_amount=24900`, `unit_amount=0`.
  - Tier 2, `up_to=250`: `unit_amount=400`.
  - Tier 3, `inf`: `unit_amount=250`.
  - A monthly job sets the quantity to the number of active tenants. Stripe always bills the first tier's flat amount, even at quantity 0 ([tiered pricing](https://docs.stripe.com/subscriptions/pricing-models/tiered-pricing)), which matches "$249 including 25."
- **Brand plan:** flat prices, monthly or annual.
- **Managed sending:**
  - A Billing Meter with `sum` aggregation and a metered price using `transform_quantity[divide_by]=1000`, `round=up`.
  - Meter events carry an `identifier` for idempotency.
  - The monthly minimum (Q21) needs either a flat price on the add-on or an invoice item. Open question.
- **The caveat:**
  - Stripe's usage-billing guide is now marked **"Not Recommended… Unless you maintain an existing Billing Meters integration, use Metronome"** ([guide](https://docs.stripe.com/billing/subscriptions/usage-based/implementation-guide)).
  - Meters stay "fully supported for existing integrations."
  - Metronome requires contacting a Stripe representative and doesn't support the Stripe Dashboard or Workflows. Checkout support is limited ([comparison](https://docs.stripe.com/billing/subscriptions/usage-based/compare-metronome)). That's heavy for a solo founder with one metered line.
  - **So:** keep a `usage_ledger` table in Postgres as the source of truth, push it to Stripe daily, and keep the Stripe code behind one `billing.ts` module.
- **Agent tooling:** Stripe offers an official MCP server ([docs](https://docs.stripe.com/mcp)) and agent skills.

### 3.18 Observability

- **`@sentry/node` 11.11.0** (v11 shipped 2026-09-23) ([migration guide](https://docs.sentry.io/platforms/javascript/guides/node/migration/v10-to-v11)):
  - Requires Node ≥20.19/22.12, and the `--import` preload.
  - Uses diagnostics channels instead of import-in-the-middle.
  - Span streaming is the default.
  - **`dataCollection` replaces `sendDefaultPii` and collects more by default, including cookies and HTTP bodies.** Turn off request bodies globally and scrub `/send`, `/render` and `/preview`.
- **Sentry pricing:** the Developer plan is free for 1 user (5k errors, 5M spans); Team is $29/mo ([pricing](https://sentry.io/pricing/)) (vendor).
- **OpenTelemetry JS 3.0.0** (2026-10-20) needs Node ≥22.15 ([release](https://github.com/open-telemetry/opentelemetry-js/releases/tag/v3.0.0)). Not needed in v1: Sentry's spans cover it. Revisit if we add Grafana or Axiom.
- **Logs:** JSON lines to stdout, collected by Fly's log shipping. Axiom's free tier (500 GB/mo) is available if search is needed ([pricing](https://axiom.co/pricing)) (vendor).
- **The SDK does not bundle Sentry.** It exposes `onFallback` and `onError` hooks, plus an optional non-blocking fallback report to our API (Q15's alert).

### 3.19 Testing

**Seam 1: HTTP API against real Postgres**
- **Vitest 5.1.0** (5.0 shipped 2026-09-03, 8–53% faster than 4.1 (vendor); `clearMocks` now defaults to true) ([blog](https://vitest.dev/blog/vitest-5.html)).
- Tests call `app.request()`, so there is no port and no HTTP server.
- **Default lane: PGlite 0.5.15**, a WASM Postgres running in-process on Postgres 18.x, with a Drizzle driver ([changelog](https://raw.githubusercontent.com/electric-sql/pglite/main/packages/pglite/CHANGELOG.md)).
  - Runs migrations once, snapshots, and gives each test file a fresh instance.
  - Needs no Docker, so it works in any agent sandbox.
  - Caveats: pre-1.0; single connection (concurrency behavior UNVERIFIED); Postgres 18 vs prod 17.
- **CI lane: `@testcontainers/postgresql` 12.2.1** with `postgres:17`, matching prod ([release](https://github.com/testcontainers/testcontainers-node/releases/tag/v12.0.0)).
  - One container per run, and one database per test file via `CREATE DATABASE … TEMPLATE`.
  - Also tests RLS under the real non-owner role and PgBouncer-style transaction scoping.
  - The test code is the same in both lanes; only the driver factory changes.

**Seam 2: the SDK's public `render()`/`send()` against a fake bundle server**
- The fake server is a tiny Hono app, built from the same contract.
- The SDK takes an injectable `fetch` (`fetch: (i, init) => fake.fetch(new Request(i, init))`). There is no network and no port.
- `vi.useFakeTimers()` drives the 60-second poll, and a temporary directory holds the disk cache.
- Cases: 304 handling, bad signatures, a corrupt cache, fallback tenant → group → default, `strict` mode, and Liquid limit errors.

**Golden files:** one `toMatchFileSnapshot` per layout × theme fixture for the MJML+Liquid compile output.

**Playwright 1.64.1:**
- A handful of editor end-to-end smoke tests.
- The same Chromium powers MCP preview screenshots.
- Email on Acid or Litmus stays the manual cross-client check (Q25).

**Not chosen:**
- `node:test`: coverage and watch mode are still experimental ([docs](https://nodejs.org/api/test.html)).
- pg-mem: an emulator, not real Postgres.

### 3.20 CI (GitHub Actions)

- **Actions:**
  - `actions/setup-node@v7` (7.1.0). Since v6, automatic caching covers npm only, so set `cache: pnpm` explicitly ([releases](https://github.com/actions/setup-node/releases)).
  - `pnpm/action-setup@v6` (6.1.1).
- **Jobs:**
  1. `check`: `pnpm check` (lint, typecheck, unit tests with PGlite). Target under 2 minutes.
  2. `pg`: Testcontainers against `postgres:17`.
  3. `sdk-matrix`: Node 20.19 / 22 / 24 / 26, plus a non-blocking 27-alpha.
  4. `e2e`: Playwright, on PRs that touch the editor.
  5. `pack`: publint and attw on the SDK and CLI tarballs.
- **Pricing:**
  - Linux 2-core is $0.006/min after the up-to-39% cut on 2026-01-01 ([changelog](https://github.blog/changelog/2026-01-01-reduced-pricing-for-github-hosted-runners-usage/), [runner pricing](https://docs.github.com/en/billing/reference/actions-runner-pricing)).
  - The planned self-hosted runner charge was postponed.
  - Free minutes for private repos: UNVERIFIED.
  - Public repos, such as the MIT SDK if it lives in its own repo, are free.

---

## 4. Agent-friendliness practices

**Repo layout.** Shallow, with one obvious home for each concept:

```
livery/
  AGENTS.md                 # canonical agent guide (commands, conventions, glossary pointer)
  CLAUDE.md                 # one line: @AGENTS.md
  DECISIONS.md  GLOSSARY.md    # decisions and domain terms (Q36)
  pnpm-workspace.yaml       # workspace + catalogs + supply-chain settings
  tsconfig.base.json
  apps/
    api/        # Hono app, routes/, db/ (Drizzle schema + SQL migrations), jobs/ (pg-boss), main.ts, worker.ts
    editor/     # Vite + React SPA
  packages/
    contract/   # Zod schemas + createRoute() definitions; the single source of API truth
    render/     # LiquidJS engine config, allowlist, filters, fallback chain (shared by SDK, API, editor)
    compile/    # MJML pipeline, Liquid tokenizing, publish checks (server-only)
    sdk/        # `liverymail`: render(), send(), polling, disk cache, signature verify
    send-smtp/  send-mailgun/
    cli/        # `livery` CLI + stdio MCP server
```

**AGENTS.md.**
- It's an open format stewarded by the Agentic AI Foundation under the Linux Foundation ([agents.md](https://agents.md)).
- Claude Code reads AGENTS.md only when no CLAUDE.md exists. If both exist, CLAUDE.md must import `@AGENTS.md` ([Claude Code docs](https://code.claude.com/docs/en/memory#agents-md)).
- Keep it under about 150 lines:
  - The exact commands.
  - "Where does X live."
  - Glossary rules: never write brand, org, client or account.
  - Hard rules:
    - Every query goes through `withWorkspace()`.
    - No `enum` (use `as const` unions).
    - Every new table gets RLS.
    - The SDK never throws out of `send()`.
  - Links to llms.txt files.
- Add short per-package AGENTS.md files only where a package has its own rules (sdk, render).

**One command per question.**

| Command | What it does | Target time |
| --- | --- | --- |
| `pnpm check` | Lint, typecheck, unit and API tests (PGlite) | < 60 s locally |
| `pnpm test --filter @livery/sdk` | One package | — |
| `pnpm test:pg` | Testcontainers lane | — |
| `pnpm test:e2e` | Playwright | — |
| `pnpm dev` | API with `node --watch src/main.ts`, plus Vite | — |
| `pnpm db:generate` / `pnpm db:migrate` | drizzle-kit | — |

**Type-checked contracts end to end.**
- Zod contract → Hono handlers → `hc` client in the editor → type-only imports in the SDK.
- Changing a response shape breaks `tsc -b` everywhere it matters. That's the fastest feedback an agent gets.
- `isolatedDeclarations` keeps the SDK's public types explicit and reviewable.

**Determinism.**
- No network in default tests, fake timers, fixed `Date` in fixtures.
- Golden files for compiler output.
- Vitest 5's `clearMocks` default.
- No snapshot tests of React components; test behavior instead.

**Low magic.**
- Code-based routes, no codegen except drizzle-kit SQL migrations.
- No DI container, no decorators (also banned by `erasableSyntaxOnly`).
- No ORM relations for writes.
- One module per external service: `billing.ts`, `ses.ts`, `r2.ts`.

**Docs that agents can pull:**
- **llms.txt** (checked live): Hono, Drizzle, Better Auth, Zod, Vite, React, TanStack, LiquidJS, Stripe, Cloudflare, Fly.io, Vitest, React Email and shadcn publish it. MJML, Maizzle and Tailwind don't.
- **Official doc MCP servers:** Stripe (`mcp.stripe.com`, [docs](https://docs.stripe.com/mcp)), Cloudflare (`docs.mcp.cloudflare.com/mcp`, [docs](https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/)), Better Auth (`mcp.better-auth.com/mcp`, [docs](https://better-auth.com/docs/1.6/ai-resources/mcp)).
- TanStack removed its MCP in favor of `tanstack search-docs` ([note](https://tanstack.com/cli/latest/docs/mcp-migration)).
- **Context7 MCP** (4.5.0) covers the rest. Its free tier is 1,000 calls a month ([plans](https://context7.com/plans)).
- **Vendor MJML docs locally.** MJML has no llms.txt, so check a trimmed copy of the component reference into `docs/vendor/mjml.md`.
- **Livery's own docs** should publish `llms.txt` and `llms-full.txt` from day one. Customers' agents are part of the go-to-market (MCP, Q40).

**Supply-chain hygiene.** Agents add dependencies freely, so:
- Keep pnpm's 1-day `minimumReleaseAge` and `strictDepBuilds`.
- Pin exact versions for fast-moving dependencies: better-auth, drizzle, hono v5, mjml minor.
- Use Renovate with grouped weekly updates.

---

## 5. Risks and things to re-check later

| Risk | Why it matters | Re-check |
| --- | --- | --- |
| **LiquidJS advisories** | Tenant templates run in customers' processes. 18 advisories in 2026, including CVSS 10 RCE CVE-2026-45618 | Every release. Subscribe to the advisories feed. The publish allowlist and signed bundles are the real defense. |
| **Drizzle 1.0 is RC** | Critical path, pre-1.0 | Upgrade to GA when it ships. If it hasn't shipped by launch, stay on the pinned RC. |
| **Hono v5 RC** | Major release near; notes empty | Upgrade within the build once GA. Watch for `hc` type changes. |
| **Fly MPG GA status, no in-place major upgrades, MPG v2 beta** | The database is the hardest thing to move | Before launch. Fallback: PlanetScale Postgres HA ($15) in us-east-1. |
| **Stripe Billing Meters "Not Recommended"** | A future deprecation could force a migration | Quarterly. The usage ledger in Postgres keeps the move small. |
| **MCP spec churn** | 2026-07-28 was a breaking redesign (stateless); SDK v2 is 3 months old | Before v1.1. Use the `codemod` package for SDK updates. |
| **Better Auth release pace** | Near-daily releases; 1.8 beta changes OAuth | Pin exact versions, read the changelog on each bump. Confirm API keys are hashed at rest. |
| **TS 7 has no programmatic API** | Tools needing the TS API (typescript-eslint, some codegen) need `tsc6` | When TS 7.1 GA ships its API. |
| **Oxfmt, tsdown, PGlite, publint, attw are 0.x** | All off the runtime path (dev and test only) | Swap Prettier for oxfmt at 1.0. Adopt tsdown at 1.0 if a CJS build is needed. |
| **PGlite Postgres 18 vs prod 17** | Small behavior differences | The Testcontainers CI lane catches them. Align when MPG offers 18. |
| **MJML 5 minifier and beautifier churn (5.1 and 5.2 swapped it twice)** | Output diffs between minor versions | Pin the minor version. Golden tests gate upgrades. Watch MJML 6 (dark mode, the `support-outlook-classic` flag). |
| **Classic Outlook timeline** | Determines whether MSO hacks are still needed | Microsoft says "until at least 2029". Re-check yearly. |
| **R2 + AWS SDK checksum compatibility** | Uploads fail with default CRC settings | When bumping `@aws-sdk/client-s3`. |
| **Sentry v11 data collection defaults** | Could capture recipient data, breaking the privacy promise | Lock it in config. Add a test that `beforeSend` strips bodies. |
| **Node workspace `.ts` loading under symlinks** (UNVERIFIED) | Native type stripping refuses paths under `node_modules` | Day 1 spike. Fallback: point internal `exports` at built JS. |
| **Bun 1.4** | Fast-moving after the rewrite | Re-evaluate for CLI cold start in 2027. Not on the critical path. |
| **Screenshot worker cost** | Chromium memory may need a 2 GB machine | When building MCP preview (Q42). |
| **Unverified items** | Stripo plugin pricing, Speakeasy pricing, GitHub free minutes, PGlite concurrency, the grapesjs-mjml MJML 5 status, Fly↔AWS latency | Before relying on any of them. |

---

## 6. Sources

Every source below was read on 2026-11-05. Inline links above carry the specific claims. For npm versions, see the package pages (`https://www.npmjs.com/package/<name>`) for: hono, @hono/node-server, @hono/zod-openapi, fastify, elysia, zod, valibot, arktype, @orpc/server, @trpc/server, drizzle-orm, drizzle-kit, @prisma/client, kysely, pg, postgres, better-auth, @modelcontextprotocol/server, @modelcontextprotocol/sdk, pg-boss, graphile-worker, bullmq, @aws-sdk/client-s3, @aws-sdk/client-sesv2, nodemailer, stripe, @sentry/node, vitest, @electric-sql/pglite, @testcontainers/postgresql, @playwright/test, typescript, oxlint, oxlint-tsgolint, @biomejs/biome, prettier, eslint, typescript-eslint, tsdown, tsup, publint, @arethetypeswrong/cli, liquidjs, mjml, mjml-browser, react, vite, @tanstack/react-router, @tanstack/react-query, react-hook-form, zustand, tailwindcss, grapesjs, react-email, @react-email/editor, @maizzle/framework, pnpm, turbo, nx, @upstash/context7-mcp.

**Runtime and tooling**
- Node: [v26.13.0 release](https://github.com/nodejs/node/releases/tag/v26.13.0) · [release schedule](https://raw.githubusercontent.com/nodejs/Release/main/schedule.json) · [new release model](https://nodejs.org/en/blog/announcements/evolving-the-nodejs-release-schedule) · [TypeScript support](https://nodejs.org/api/typescript.html) · [modules / require(esm)](https://nodejs.org/api/modules.html) · [test runner](https://nodejs.org/api/test.html)
- Bun and Deno: [Bun 1.4](https://bun.com/blog/bun-v1.4) · [Anthropic acquires Bun](https://www.anthropic.com/news/anthropic-acquires-bun-as-claude-code-reaches-usd1b-milestone) · [Bun joins Anthropic](https://bun.com/blog/bun-joins-anthropic) · [Deno 2.9](https://deno.com/blog/v2.9)
- Package managers and monorepo tools: [pnpm 11](https://pnpm.io/blog/releases/11.0) · [pnpm 12](https://github.com/pnpm/pnpm/releases/tag/v12.0.0) · [pnpm settings](https://pnpm.io/settings/dependency-resolution) · [Turborepo support policy](https://turbo.build/docs/getting-started/support-policy) · [Nx 24](https://nx.dev/blog/nx-24-release)
- TypeScript: [TypeScript 7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/) · [TypeScript 6.0](https://devblogs.microsoft.com/typescript/announcing-typescript-6-0/)
- Lint and format: [typescript-eslint #12518](https://github.com/typescript-eslint/typescript-eslint/issues/12518) · [ESLint 10](https://eslint.org/blog/2026/02/eslint-v10.0.0-released/) · [Oxlint type-aware stable](https://oxc.rs/blog/2026-07-22-type-aware-linting-stable) · [Oxfmt beta](https://oxc.rs/blog/2026-02-24-oxfmt-beta) · [Biome noFloatingPromises](https://biomejs.dev/linter/rules/no-floating-promises/) · [VoidZero joins Cloudflare](https://voidzero.dev/posts/voidzero-cloudflare)
- Build tools: [tsdown](https://tsdown.dev/guide/) · [tsup README](https://github.com/egoist/tsup) · [Rolldown 1.0](https://voidzero.dev/posts/announcing-rolldown-1-0)

**API, data, jobs**
- Hono: [testing](https://hono.dev/docs/guides/testing) · [RPC](https://hono.dev/docs/guides/rpc) · [benchmarks (vendor)](https://hono.dev/docs/concepts/benchmarks) · [node-server v2](https://github.com/honojs/node-server/releases/tag/v2.0.0)
- Other frameworks: [Fastify type providers](https://fastify.dev/docs/latest/Reference/Type-Providers/) · [Fastify testing](https://fastify.dev/docs/latest/Guides/Testing/) · [Elysia on Node](https://elysiajs.com/integrations/node) · [Elysia at a glance (vendor)](https://elysiajs.com/at-glance)
- Validation and contracts: [Zod 4](https://zod.dev/v4) · [Zod JSON Schema](https://zod.dev/json-schema) · [Standard Schema](https://standardschema.dev/) · [oRPC OpenAPI](https://orpc.dev/docs/openapi/openapi-specification) · [tRPC OpenAPI](https://trpc.io/docs/openapi) · [hono-openapi](https://github.com/rhinobase/hono-openapi) · [Hey API](https://heyapi.dev/openapi-ts/get-started) · [Stainless joins Anthropic](https://www.stainless.com/blog/stainless-is-joining-anthropic) · [Speakeasy + Google](https://www.speakeasy.com/blog/partnering-with-google)
- ORMs and drivers: [Drizzle get started](https://orm.drizzle.team/docs/get-started-postgresql) · [Drizzle RLS](https://orm.drizzle.team/docs/rls) · [Drizzle PGlite](https://orm.drizzle.team/docs/connect-pglite) · [Drizzle v1.0.0-rc.5](https://github.com/drizzle-team/drizzle-orm/releases/tag/v1.0.0-rc.5) · [Prisma 7](https://www.prisma.io/blog/announcing-prisma-orm-7-0-0) · [Prisma 7 upgrade](https://www.prisma.io/docs/orm/more/upgrade-guides/upgrading-versions/upgrading-to-prisma-7) · [Prisma release status](https://www.prisma.io/docs/orm/release-status) · [Kysely](https://kysely.dev/) · [postgres.js v4](https://github.com/porsager/postgres/releases/tag/v4.0.0)
- Postgres hosting: [Fly MPG docs](https://fly.io/docs/mpg/) · [Fly MPG v2 changelog](https://fly.io/changelog/managed-postgres-v2-toronto.md) · [Neon pricing](https://neon.com/pricing) · [Neon scale-to-zero](https://neon.com/docs/introduction/scale-to-zero) · [Supabase pricing](https://supabase.com/pricing) · [PlanetScale pricing](https://planetscale.com/pricing) · [PlanetScale Postgres GA](https://planetscale.com/blog/planetscale-for-postgres-is-generally-available)
- Multi-tenancy: [Postgres RLS](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) · [set_config](https://www.postgresql.org/docs/current/functions-admin.html) · [PgBouncer features](https://www.pgbouncer.org/features.html) · [AWS RLS multi-tenant guide](https://aws.amazon.com/blogs/database/multi-tenant-data-isolation-with-postgresql-row-level-security/) · [Supabase RLS performance](https://supabase.com/docs/guides/database/postgres/row-level-security-performance)
- Jobs: [pg-boss](https://github.com/timgit/pg-boss) · [Graphile Worker](https://worker.graphile.org/) · [BullMQ PostgreSQL](https://docs.bullmq.io/guide/postgresql) · [Inngest pricing](https://www.inngest.com/pricing) · [Inngest self-hosting](https://www.inngest.com/docs/self-hosting) · [Trigger.dev pricing](https://trigger.dev/pricing) · [Trigger.dev self-hosting](https://trigger.dev/docs/self-hosting/overview)

**Auth, MCP, infrastructure, billing, observability**
- Better Auth: [releases](https://github.com/better-auth/better-auth/releases) · [organization](https://www.better-auth.com/docs/plugins/organization) · [oauth-provider](https://www.better-auth.com/docs/plugins/oauth-provider) · [mcp](https://www.better-auth.com/docs/plugins/mcp) · [sso](https://www.better-auth.com/docs/plugins/sso) · [api-key](https://www.better-auth.com/docs/plugins/api-key) · [Auth.js joins Better Auth](https://www.better-auth.com/blog/authjs-joins-better-auth)
- Clerk and WorkOS: [Clerk pricing](https://clerk.com/pricing) · [Clerk CIMD GA](https://clerk.com/changelog/2026-09-17-client-id-metadata-documents-ga) · [WorkOS pricing](https://workos.com/pricing) · [WorkOS MCP](https://workos.com/docs/authkit/mcp)
- MCP: [spec 2026-07-28 changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog) · [authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) · [TypeScript SDK releases](https://github.com/modelcontextprotocol/typescript-sdk/releases)
- Hosting: [Fly pricing](https://fly.io/docs/about/pricing/) · [Fly autostop](https://fly.io/docs/launch/autostop-autostart/) · [Railway pricing](https://railway.com/pricing) · [Render pricing](https://render.com/pricing) · [Render free tier](https://render.com/docs/free) · [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) · [Workers Node compat](https://developers.cloudflare.com/workers/runtime-apis/nodejs/)
- R2: [pricing](https://developers.cloudflare.com/r2/pricing/) · [S3 API compatibility](https://developers.cloudflare.com/r2/api/s3/api/) · [R2 aws-sdk-js-v3 example](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/) · [R2 release notes](https://developers.cloudflare.com/r2/platform/release-notes/)
- SES: [pricing](https://aws.amazon.com/ses/pricing/) · [tenant management](https://docs.aws.amazon.com/ses/latest/dg/tenants.html)
- Stripe: [API upgrades](https://docs.stripe.com/upgrades) · [usage-based implementation guide](https://docs.stripe.com/billing/subscriptions/usage-based/implementation-guide) · [Meters vs Metronome](https://docs.stripe.com/billing/subscriptions/usage-based/compare-metronome) · [legacy usage records removed (basil)](https://docs.stripe.com/changelog/basil/2025-03-31/deprecate-legacy-usage-based-billing) · [tiered pricing](https://docs.stripe.com/subscriptions/pricing-models/tiered-pricing) · [recording usage](https://docs.stripe.com/billing/subscriptions/usage-based/recording-usage-api) · [Billing pricing](https://stripe.com/billing/pricing) · [Tax pricing](https://stripe.com/tax/pricing) · [Stripe MCP](https://docs.stripe.com/mcp)
- Sentry and OpenTelemetry: [Sentry v10→v11 migration](https://docs.sentry.io/platforms/javascript/guides/node/migration/v10-to-v11) · [Sentry pricing](https://sentry.io/pricing/) · [OpenTelemetry JS 3.0.0](https://github.com/open-telemetry/opentelemetry-js/releases/tag/v3.0.0)
- Logging and metrics vendors: [Axiom pricing](https://axiom.co/pricing) · [Grafana pricing](https://grafana.com/pricing) · [Better Stack pricing](https://betterstack.com/pricing)

**Email rendering and editor**
- MJML: [releases](https://github.com/mjmlio/mjml/releases) · [v5.0.0](https://github.com/mjmlio/mjml/releases/tag/v5.0.0) · [MRML](https://github.com/jdrouet/mrml)
- React Email and Maizzle: [React Email 6](https://resend.com/blog/react-email-6) · [React Email editor](https://react.email/docs/editor/overview) · [react-email #1767](https://github.com/resend/react-email/issues/1767) · [Maizzle releases](https://github.com/maizzle/framework/releases)
- Block editors: [grapesjs-mjml](https://github.com/GrapesJS/mjml) · [Unlayer pricing](https://unlayer.com/pricing) · [Beefree pricing](https://developers.beefree.io/pricing-plans)
- Outlook: [new Outlook availability](https://learn.microsoft.com/en-us/microsoft-365-apps/outlook/get-started/guide-product-availability) · [Office 2024 lifecycle](https://learn.microsoft.com/en-us/lifecycle/products/office-2024)
- LiquidJS: [releases](https://github.com/harttle/liquidjs/releases) · [options source](https://raw.githubusercontent.com/harttle/liquidjs/master/src/liquid-options.ts) · [security model](https://liquidjs.com/tutorials/security-model) · [advisories](https://github.com/harttle/liquidjs/security-advisories) · [GHSA-gf2q-c269-pqgc](https://github.com/harttle/liquidjs/security/advisories/GHSA-gf2q-c269-pqgc)
- Frontend: [React 19.3](https://react.dev/blog/2026/09/09/react-19-3) · [Vite 8](https://vite.dev/blog/announcing-vite8) · [Next.js 16.4](https://nextjs.org/blog/next-16-4) · [TanStack Start 1.0](https://tanstack.com/blog/tanstack-start-1-0) · [shadcn changelog](https://ui.shadcn.com/docs/changelog)

**Testing and CI**
- Test tools: [Vitest 5](https://vitest.dev/blog/vitest-5.html) · [Vitest 4](https://vitest.dev/blog/vitest-4) · [Testcontainers v12](https://github.com/testcontainers/testcontainers-node/releases/tag/v12.0.0) · [PGlite changelog](https://raw.githubusercontent.com/electric-sql/pglite/main/packages/pglite/CHANGELOG.md)
- GitHub Actions: [setup-node releases](https://github.com/actions/setup-node/releases) · [runner price cut](https://github.blog/changelog/2026-01-01-reduced-pricing-for-github-hosted-runners-usage/) · [Actions pricing changes](https://github.blog/changelog/2025-12-16-coming-soon-simpler-pricing-and-a-better-experience-for-github-actions/) · [runner pricing](https://docs.github.com/en/billing/reference/actions-runner-pricing)

**Agent docs**
- [agents.md](https://agents.md) · [Claude Code memory / AGENTS.md](https://code.claude.com/docs/en/memory#agents-md) · [Context7 plans](https://context7.com/plans) · [Cloudflare docs MCP](https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/) · [Better Auth MCP](https://better-auth.com/docs/1.6/ai-resources/mcp) · [TanStack MCP migration](https://tanstack.com/cli/latest/docs/mcp-migration)
