# The CLI needs Node 22.18 to load TypeScript; the SDK supports Node 20.19 and CommonJS through require(esm)

`livery push` loads the developer's `livery.templates.ts` with a plain `import()`. Node runs a `.ts` file that way only where type stripping is on by default: 22.18 and later in the 22 line, and 23.6 and later. On Node 20.19 the default `livery push` failed with `ERR_UNKNOWN_FILE_EXTENSION` while `@liverymail/cli` claimed `>=20.19`. The CLI's `engines` is now `^22.18.0 || >=23.6.0`, and a `.ts` file that Node can't load fails with the code `typescript_unsupported`, which names the Node version and the two ways out: a newer Node, or `--file` with compiled JS. A compiled `livery.templates.js` still works on any Node the CLI runs on.

We chose the honest requirement over making Node 20 load TypeScript because there is no supported way to do that without a new dependency: Node 20 has no type stripping at all, and `module.stripTypeScriptTypes` only exists from 22.13. Bundling a loader such as `tsx` would add a large dependency to every CLI install for a Node line that reached end of life in April 2026. Looking for a `.js` file before the `.ts` one would quietly push a stale compiled copy whenever both exist.

## The SDK and adapters stay ESM-only; CommonJS apps load them with `require(esm)`

`liverymail`, `@liverymail/send-smtp` and `@liverymail/send-mailgun` claim Node `>=20.19` and support CommonJS apps (US 20). We ship ESM only and rely on `require(esm)`, which is on by default from Node 20.19 and 22.12: exactly the `engines` floor. It works because nothing in the published graph uses top-level await. We chose that over a dual ESM and CJS build because a second build doubles every vendored file (ADR 0018) and risks two copies of the SDK's state in one process (the dual-package hazard), for Node versions that are already out of support. attw stays on its `esm-only` profile, which skips the CommonJS resolution modes; TypeScript CommonJS consumers need `module: nodenext` with TypeScript 5.8 or later, which models `require(esm)`.

Nothing checked either claim before. CI's `pack` job now installs the packed tarballs into a scratch npm project and runs an ESM and a CommonJS consumer on Node 20.19 (`pnpm smoke:consumer --node <path>`, `scripts/release/consumer-smoke.ts`): each renders and sends a signed snapshot and loads both adapters. Locally it runs on whatever Node it's pointed at. On Node 20 and 22 before 22.13, `require(esm)` prints an `ExperimentalWarning`; that's expected.

## Considered options

- **Depend on `tsx` (or `amaro`) and register it before the import.** Works on Node 20, but adds an esbuild-sized dependency to the CLI to serve an end-of-life Node.
- **Try `livery.templates.js`/`.mjs` first, then `.ts`.** Works on Node 20 for JS users only, and picks a stale build over the source when both exist.
- **A dual ESM and CJS build of the SDK.** Supports Node before 20.19 and attw's full profile, at the cost above.

## Consequences

- The SDK (`liverymail`) still supports Node 20.19: it ships JS only and never loads the developer's TypeScript.
- Top-level await anywhere in the SDK's or an adapter's import graph would break every CommonJS app; the consumer smoke test catches it.
- Raising the SDK's floor means changing `engines` in the three packages and `OLDEST_NODE` in CI's `pack` job together.
- Moving the CLI's floor again means changing `engines` in `packages/cli/package.json` and the message in `push.ts` together.
