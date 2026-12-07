# Workspace packages run as TypeScript source, with no build step

The repo is one pnpm workspace (`apps/*`, `packages/*`) with no task runner. Every internal package's `exports` points at `src/index.ts`, and relative imports carry the `.ts` extension. Node's built-in type stripping runs the API, the CLI and scripts directly (`node apps/api/src/main.ts`), Vitest runs the tests, and one root `tsconfig.json` type-checks everything with `noEmit`. We chose this over per-package `dist/` builds because agents and humans get one fewer step and one fewer stale-output bug, and the day-1 risk in `research/STACK.md` §3.1 (Node refusing `.ts` behind workspace symlinks) turned out not to apply: pnpm links resolve to real paths outside `node_modules`.

## Consequences

- Only erasable TypeScript is allowed (`erasableSyntaxOnly`): no `enum`, no parameter properties, no runtime namespaces. Use `as const` unions.
- Published packages (`liverymail`, `@liverymail/cli`) will need an emit step (`tsc` with declarations, then publint/attw) when #21 ships them. That step should add `exports` conditions for built JS, not replace the source entry used inside the repo.
- The SDK currently imports `@livery/render` and types from `@livery/contract` across the workspace. Publishing must bundle or publish those too.
- Runtime is Node 24 everywhere: development (`.node-version`), CI (`setup-node` reads `.node-version`) and the production image (`FROM node:24-slim` in `apps/api/Dockerfile`). The spec names Node 26. We started on 24 because the dev machine had it, and kept production and CI on the same line so what runs in production is what the tests ran on. Node 24 is an LTS line, in maintenance until April 2028, so that is a supported runtime, not a stopgap; but 26 has been LTS since October 2026 and is the one to move to. Nothing here depends on 26. When moving, bump `.node-version`, both `FROM` lines in the Dockerfile, `engines.node` in package.json and `@types/node` together (follow-up).
