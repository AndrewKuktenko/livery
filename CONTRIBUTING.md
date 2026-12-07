# Contributing to Livery

Thanks for helping. Livery is free and open source (AGPL-3.0; the npm packages are MIT).

## Before you start

- **Bugs:** open an issue with what you did, what you expected and what happened. Screenshots help.
- **Features:** open an issue first, so we can agree on the shape before you write the code.
- **Security problems:** don't open an issue; see [SECURITY.md](SECURITY.md).

## Working on the code

You need Node 24.12 or later and pnpm. [AGENTS.md](AGENTS.md) lists every command; the ones you need most:

```sh
pnpm install
pnpm dev                       # API on :8787 with an in-memory database, editor on :5173
pnpm vitest run --project api  # one test seam
pnpm check                     # lint, typecheck, glossary and all tests: run before every push
```

- Find your way with [docs/architecture.md](docs/architecture.md) (a map of every file) and [GLOSSARY.md](GLOSSARY.md) (the words the code uses; `pnpm check` enforces them).
- Bigger decisions are recorded in [docs/adr/](docs/adr/). A change that reverses one adds a new ADR.
- Test through the seams AGENTS.md describes, not internals.

## Pull requests

Keep a pull request to one change, with a title that says what it does for the person using Livery. Make sure `pnpm check` passes. By sending one, you agree your contribution is licensed under the same license as the code it changes.
