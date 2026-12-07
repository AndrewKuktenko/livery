# The hosted Render server is the one place recipient data reaches Livery, and it keeps none

**Amended by ADR 0052.** Sending (`POST /v1/send`, ADR 0051) now reaches Livery with recipient data too, and the Sent log keeps each recipient's address for 30 days. The Render server itself still keeps nothing, as below.

DECISIONS.md Q5 says the SDK renders locally so that no recipient data reaches Livery's servers. The Render server (`apps/render-server`, `POST /v1/render`) exists for platforms that don't run Node, and the hosted one breaks Q5 on purpose: a platform that calls it sends each recipient's payload to Livery and gets the rendered email back. It's a deliberate exception for the customers who choose it. Self-hosting the same server next to their app keeps Q5 whole, and it's the answer for a customer who can't accept the exception; `docs/render-api.md` and the privacy policy must say so.

The hosted server keeps nothing. Recipient data and rendered emails live in memory for the length of one request:

- **No disk.** Hosted mode (`mode: "hosted"`, `LIVERY_RENDER_MODE=hosted`) gives every SDK `cacheDir: false`, so not even bundles are at rest, and `configFromEnv` refuses `LIVERY_CACHE_DIR` in hosted mode rather than ignore it. `test/modes.test.ts` points the OS temp directory (the SDK's default cache) at an empty directory, renders, and asserts it stays empty.
- **No logs of content.** The access log records the route, status, duration, the Workspace the SDK key names, the Template key, the Version and the error code: what alerts already carry (ADR 0015), plus timing. Never the body, the data, the rendered subject, HTML or text, or the SDK key. A body that fails validation logs no Template, since its fields can't be trusted to be one. `test/access-log.test.ts` sends marked data through every path, failures included, and asserts none of it is logged.
- **No Sentry bodies.** Internal errors go to Sentry with the API's settings (ADR 0019), copied into `src/sentry.ts`; `test/sentry.test.ts` proves the body, key, headers and query string never reach it.
- **Error messages are the SDK's.** They name the Template, variable or Liquid problem, never the data, and go only to the caller who sent it.

Inside, the server is the SDK: one `createLivery` per SDK key (and per strictness, since `strict` is an SDK option), made on the key's first request and kept in an LRU of `maxWorkspaces` (default 500), so polling, ETags, signature checks and the Workspace binding (ADR 0008, 0014) are the SDK's own. Hosted, anyone can invent a well-formed key, and each new key costs an SDK that fetches from Livery, so the server adds what the SDK doesn't do:

- **A revoked key stops rendering.** The SDK keeps its last good bundle when a poll fails, which is right in a customer's process and wrong for a server: the server watches each SDK's responses from Livery, and once Livery answers 401 or 403 the key gets `unauthorized`. Hosted, that SDK is closed and dropped, and the key is answered `unauthorized` for a minute (`REFUSED_FOR_MS`) without Livery being asked; after that its next request makes a new SDK. Self-hosted, the one SDK keeps polling, and `/readyz` is 503 while Livery refuses its key.
- **Unaccepted keys wait apart.** A new key's SDK sits in a small LRU of its own (50) until Livery answers its first fetch with anything but 401 or 403, and only then joins the `maxWorkspaces` LRU, so invented keys never evict a Workspace's SDK. Keys over 256 characters (`MAX_SDK_KEY_LENGTH`) are refused before anything is made.
- **A token bucket per Workspace** (default 50 a second, bursts of 100), keyed by the Workspace ID in the key and checked before the body is read, so one Workspace can't starve the others and a fresh key per request gets no fresh bucket. A second, global bucket (10 a second, bursts of 50) limits SDKs made for keys not in memory, so a flood of new keys can't keep the server fetching. Both run on a monotonic clock. Self-hosted has neither: its one key is the customer's own.

**Its own process holds no API secret.** On Fly the `render` process group shares the app's secrets with the API (`DATABASE_URL`, the signing key, R2 and AWS credentials), and the process renders untrusted Liquid with recipient data, so `fly.toml` starts it through `apps/render-server/bin/render-env.sh`, which `exec`s it under `env -i` with only the variables the server reads; `test/render-env.test.ts` fails if the server reads one the list leaves out. A separate Fly app with only its own secrets would be the stronger isolation (nothing of the API's on its machines at all, and a hostname of its own); it waits because staging stays at $0, and is the move once the domain is set up or the hosted server takes real traffic (docs/runbook.md, "The Render server").

Self-hosted mode renders with one `LIVERY_SDK_KEY`, accepts only that key, keeps its disk cache (so a restart while Livery is down still renders) and makes its SDK at start, so `/readyz` turns ready once the cache or the first poll loads a bundle. The SDK gained `loadedVersion()` for that.

## Considered options

- Hosting only, with no self-hosted image: simpler, but then every non-Node platform would have to accept the Q5 exception.
- Per-call `strict` in the SDK instead of a second SDK per key: one bundle in memory instead of two, but a change to the published SDK's surface for a mode meant for CI and staging, where the extra SDK costs little.
- Rate limiting per raw key: what the server first built, since the key is all it knows before it asks Livery anything. But a fresh random key per request got a full bucket each time, and the 10,000 buckets of keys up to any length cost memory. The Workspace ID in a key can be invented too, which the global bucket for new SDKs covers; someone who knows a Workspace's ID can spend its bucket with invented keys, which they could also do by sending it too many emails' worth of data, and which ends once Livery refuses the keys.
- A separate Fly app for the Render server from the start: the stronger isolation, but a second always-on machine and address while staging must cost nothing.

## Consequences

- Anything that would keep request content beyond the request (a response cache, request logging, a queue) contradicts this ADR and needs a new one.
- The hosted limits are in memory per machine; with several machines a Workspace's real limit is the per-machine limit times the machine count.
- A variable the Render server starts reading must go in `render-env.sh`'s allowlist too, or the hosted server never sees it.
- Sends through the Render API are out of scope (spec #27): it renders only, so recipient addresses aren't sent unless the data holds them.
