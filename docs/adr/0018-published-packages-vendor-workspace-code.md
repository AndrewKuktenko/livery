# Published packages vendor private workspace code from a tsc emit

(Superseded in part by ADR 0106: `@livery/embed` is no longer published, and `liverymail` has no `server` entry.)

Eight packages are published to npm: `liverymail`, `@liverymail/cli`, `@livery/embed` (the embedded editor's `mountEditor` and `embed.js`, ADR 0040) and the send adapters `@liverymail/send-smtp`, `@liverymail/send-mailgun`, `@liverymail/send-ses`, `@liverymail/send-resend` and `@liverymail/send-sendgrid`. The first two import private workspace packages: the SDK needs `@livery/render` and the signing payload, bundle types and API-key parser from `@livery/contract`; the CLI's MCP server validates input with the contract's Zod schemas. We publish neither private package. Instead `pnpm release:check` (`scripts/release/build-packages.ts`) runs `tsc -p tsconfig.emit.json`, which emits JS and `.d.ts` for the published packages and the vendored modules into `.emit/` in the repo's layout, and `scripts/release/assemble.ts` walks each package's import graph from its entries, copies only the files reached into its `dist/`, puts vendored files under `dist/vendor/<package>/`, and rewrites specifiers to relative `.js` paths. Any other bare import must be one of the package's `dependencies`, or the build fails naming the file. In the repo nothing changes: `exports` still point at `src/*.ts` (ADR 0001), and `publishConfig` swaps in the `dist/` entries when `pnpm pack` builds the tarball, which publint and attw then check.

The SDK must not depend on Zod (the spec keeps it to little more than `liquidjs`), so the bundle, manifest and snapshot shapes now live as plain types in `@livery/contract/bundle-types`, and `bundle.ts` asserts at compile time that each Zod schema infers exactly its plain type. The SDK and render import the plain types.

The adapters vendor nothing: they import only types from `liverymail`, which they name as a peer dependency (`workspace:^`, so a packed adapter accepts any compatible liverymail), and `nodemailer` for the SMTP one, also a peer. The SES one signs its requests with `aws4fetch`, an ordinary dependency. `build-packages.ts` emits and packs them the same way, with `exports` swapped to `dist/` by `publishConfig`, and runs publint and attw on them too.

## Considered options

- **A bundler with declaration bundling (tsdown, or rolldown with rolldown-plugin-dts).** One file per package and tree-shaken types. But tsdown and the dts plugin are 0.x, and the plugin supports TypeScript 7.0 only through a deprecated fallback. The research (`research/STACK.md` §3.12) picked plain `tsc` emit to keep pre-1.0 tools out of what we publish.
- **Publish `@livery/render` and `@livery/contract` too.** No vendoring, but every internal refactor becomes a public API, and the contract would drag Zod and `@hono/zod-openapi` into every SDK install.
- **Rewrite specifiers with TypeScript `paths`.** `tsc` doesn't rewrite bare specifiers in its output, so a post-processing step is needed either way.

## Consequences

- Private packages need a `version` (0.0.0) so `pnpm pack` can resolve their `workspace:*` ranges. They appear only in the packed `devDependencies`, which installs ignore.
- A new runtime import from a private package into the SDK or CLI needs a `vendor` entry in `build-packages.ts` and its file in `tsconfig.emit.json`; otherwise `pnpm release:check` (CI's `pack` job) fails.
- The CLI ships the whole contract and depends on `zod` and `@hono/zod-openapi`. The SDK's only dependency is still `liquidjs`.
- Changing a bundle shape means changing `bundle-types.ts` and the Zod schema together; `tsc` fails if they drift.
- The release gate (`scripts/release/gate.ts`) refuses to publish unless the tag matches every published package's version and `LIVERY_PUBLIC_KEYS` holds a key.
