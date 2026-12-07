# The API serves the built editor on its own origin

In production the editor and the API share one origin, as ADR 0017 asked: the API serves the built editor. The Dockerfile builds `apps/editor` with Vite in a separate stage and copies `dist/` into the API image, and sets `LIVERY_EDITOR_DIR` to it. `main.ts` passes that directory to `createApp` (`AppDeps.editorDir`), which registers `src/editor.ts` after every API route:

- `/assets/*` are Vite's content-hashed files, served with `cache-control: public, max-age=31536000, immutable`. A missing one is a 404, never index.html, so a stale page that asks for an old chunk fails loudly instead of parsing HTML as JavaScript.
- Any other GET gets the file if one exists, otherwise `index.html`, with `cache-control: no-cache`, and the editor's router takes over. That is how a deep link like `/w/<id>/templates/booking.confirmed` works, and why a deploy reaches the next page load.
- The API's own paths are never shadowed, not even by a 404: `/v1` (with Better Auth's `/v1/auth`), `/healthz`, `/openapi.json`, `/dev` and `/images`.

The editor needs no production configuration: its client already calls `window.location.origin` (`src/api.ts`) and Better Auth's endpoints by relative path (`src/session.ts`). Better Auth always trusts `LIVERY_BASE_URL`, so with the editor on that origin `LIVERY_EDITOR_ORIGINS` is only for other origins. With `LIVERY_EDITOR_DIR` unset (development, tests) the API serves no editor and Vite serves it as before. A `LIVERY_EDITOR_DIR` without `index.html` refuses to start, so a broken image fails the deploy's health check.

## Considered options

- **A second Fly app for the editor** (a static server image), on the same origin with `/v1` routed to the API, or on an origin of its own. Two apps to deploy in step, and either a path-routing proxy in front of both, or cross-origin cookies (`SameSite=None`) and CORS for sign-in, which ADR 0017 keeps for the later embedded editor.
- **Fly's `[[statics]]`** in `fly.toml`: Fly's proxy serves files from the image without reaching Node. As documented it has no SPA fallback (a deep link would 404) and no setting for cache headers.
- **Cloudflare Pages or R2 behind a Worker** that proxies `/v1`: a second deploy target and another account's config to keep in step with each API release.
- **`serveStatic` from `@hono/node-server`**: covers the files but not the fallback and cache rules, which would still need the wrapper. The handler is a page of code with no new dependency.

## Consequences

- The editor is deployed with the API: same image, same rolling deploy, same rollback (`fly deploy --image`). An editor-only release is an API deploy.
- The API machines serve the editor's assets. They are about a megabyte, cached for a year in browsers; if traffic grows, put a CDN in front of the API's origin, and the cache headers already say what may be cached.
- Every GET the API doesn't know, outside its reserved paths, now answers 200 with index.html in production rather than a JSON 404. Clients of the API use `/v1`, which still gets JSON.
- A new top-level API path (outside `/v1`) must be added to `API_PATHS` in `src/editor.ts`, or the editor answers it in production.
