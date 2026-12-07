# The editor calls the API through a typed client built from the contract, on the API's origin

The editor (`apps/editor`, React 19 + Vite, TanStack Router and Query, shadcn/ui-style components on Tailwind 4) calls the API with Hono's typed client, `hc<ApiRoutes>`. `ApiRoutes` is built in `@livery/contract` (`src/routes.ts`) from `API_ROUTES`, the list of every `createRoute()` definition, by asking `OpenAPIHono.openapiRoutes()` for its return type. It is a type only: the editor imports nothing from `apps/api`, and changing a response schema in the contract breaks the editor's typecheck. A Seam 1 test (`apps/api/test/typed-client.test.ts`) fails if `API_ROUTES` and the API's OpenAPI document list different routes, and calls a few routes through `hc` to prove the types and paths line up.

The editor is served from the API's origin. In development, Vite proxies `/v1` to the API, so the Better Auth session cookie is first-party, sign-in needs no CORS, and the `livery-workspace` header names the Workspace on each call. Better Auth still checks the `Origin` of sign-in requests: the dev API trusts `http://localhost:5173` by default, and `LIVERY_EDITOR_ORIGINS` adds others (the Playwright smoke test sets its own). Production has the same shape: the API serves the built editor on its own origin (ADR 0029).

Drafts save themselves 400 ms after the operator stops typing (`useAutosave`), and the preview re-renders from the saved drafts through `POST /v1/preview` (ADR 0016). There is no client-side render: the API's preview is the publish path, so what the editor shows is what the SDK sends. Publish waits until no save is pending.

## Considered options

- `hc<typeof app>` from `apps/api`: the documented Hono pattern, but `createApp` registers routes in separate `register*Routes` functions, so the app's type carries no routes; chaining them all would rewrite every route file. It would also make the editor depend on the API's server code for its types.
- An OpenAPI code generator (openapi-typescript and a fetch wrapper): a build step and generated files to keep in sync, for types the contract already has.
- A separate editor origin with CORS and `SameSite=None` cookies: needed later for the embedded tenant editor (v1.1, platform-signed tokens rather than sessions), not for operators.

## Consequences

- A new route must be added to `API_ROUTES` as well as registered in the API; the route-list test says so when it isn't.
- Better Auth's own endpoints (`/v1/auth/*`) aren't contract routes; the editor calls them with plain `fetch` (`src/session.ts`).
- Two more stay outside the contract, since nothing that reads it calls them. `POST /webhooks/ses` (`routes/sending-domain.ts`, docs/adr/0059) is Amazon SNS's: it takes no Livery credential, SNS posts it as `text/plain`, and its body is checked against SNS's signature before it's parsed, so a contract schema would parse first. The dev API's `/dev/*` routes (`dev.ts`, with their Zod schemas beside them) exist only with the in-memory database, for `pnpm dev`, the reference app and the e2e tests, and never in production (docs/adr/0030).
- The editor's Playwright smoke tests (`pnpm test:e2e`) start their own API and Vite server and need Chromium, so they run outside `pnpm check`, in their own CI job.
