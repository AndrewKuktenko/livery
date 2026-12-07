# R2 is reached through aws4fetch, and Sentry never sees request data

**R2.** `apps/api/src/storage/r2.ts` talks to Cloudflare R2's S3-compatible API with aws4fetch (SigV4 over `fetch`, region `auto`, service `s3`, path-style URLs) rather than `@aws-sdk/client-s3`, which `research/STACK.md` §3.15 suggested. The store needs two calls (PUT and GET of whole objects), aws4fetch has no dependencies and is the client Cloudflare's own docs show for `fetch`, and taking an injected `fetch` lets tests run the real signing code against a fake bucket (`apps/api/test/fake-r2.ts`) with no network. It also sidesteps the AWS SDK's default CRC checksums, which have broken R2 uploads. Every request signs the body's SHA-256 (aws4fetch would otherwise send `UNSIGNED-PAYLOAD`) and all headers, so R2 rejects a body changed in transit. A 404 is a missing object; any other failure throws with R2's error code, never the credentials, so an outage is a 500 and not a "no such bundle".

**Sentry.** Sentry v11 collects request bodies, cookies, headers, query strings, user IPs and stack-frame variables unless told not to. On Livery those hold preview payloads (recipient data), session cookies and API keys. `apps/api/src/sentry.ts` turns every `dataCollection` field off, and `beforeSend` and `beforeSendSpan` strip request data and header, body and user attributes again in case an integration attaches them. `apps/api/test/sentry.test.ts` runs a real HTTP server with these options and a capturing transport, sends a request with marked secrets in the body, a cookie, the `authorization` header, a custom header and the query string, makes the route fail, and asserts the error reached Sentry and none of the secrets did. With Sentry's defaults that test fails on the body and the custom header.

## Considered options

- `@aws-sdk/client-s3`: complete and familiar, but large, and it needs a custom request handler to inject a fake, and its checksum defaults need overriding for R2.
- Hand-written SigV4: no dependency, but signing code is easy to get subtly wrong and aws4fetch is small and widely used.
- Sentry with `beforeSend` scrubbing only: one layer, and it misses spans, which carry headers and bodies as attributes in v11's streamed spans.

## Consequences

- Image uploads (#16) should use `createR2Bucket` from the same module rather than adding another S3 client.
- Sentry starts from `--import ./src/instrument.ts` (v11 requires the preload); `fly.toml` does this for both processes. Without `SENTRY_DSN` it stays off.
- Changing `sentry.ts` to collect more is a privacy decision, not a debugging convenience; the test is there to make it a deliberate one.
