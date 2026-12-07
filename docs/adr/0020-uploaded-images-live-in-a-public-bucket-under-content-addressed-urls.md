# Uploaded images live in a public bucket under content-addressed URLs

`POST /v1/images` stores an uploaded logo or header image in a second R2 bucket, separate from the private bundle bucket, and returns `<LIVERY_IMAGES_URL>/<workspaceId>/<sha256>.<ext>`. The bucket is public through its own custom domain, so recipients' mail clients load images straight from Cloudflare and never through the API. The key is the SHA-256 of the bytes, so an image is never overwritten or deleted, and the same file uploaded twice keeps one URL. The URL then goes into a Theme field like any other value; upload doesn't touch the Theme. The images bucket uses `createR2Bucket` (ADR 0019) with the same endpoint and token as bundles.

Uploads are PNG, JPEG or GIF, up to 1 MB (`IMAGE_TYPES`, `MAX_IMAGE_BYTES` in the contract). The first bytes of the file decide its type. The file name and the Content-Type the browser sent don't count, so HTML or SVG renamed `.png` is refused with 415. SVG and WebP are refused because Gmail and desktop Outlook don't show them. A body larger than the limit is cut off with 413 before multipart parsing, so a huge upload is never buffered.

In development and tests the store is in memory and the API serves it at `<LIVERY_BASE_URL>/images/...`. Those URLs are http, so a local preview flags them as "isn't absolute https". The publish checks stay strict: they don't make an exception for the dev origin.

## Considered options

- One bucket for bundles and images: one set of secrets. But images must be public and bundles must not be (they hold tenant copy and are gated by SDK keys).
- The API serves images from a private bucket (`GET /images/...` in production too): no public bucket. But every email open would hit the API and its machines, and sent emails would break during an API outage or a domain move. A Cloudflare custom domain is a CDN and can outlive the API.
- Random keys with an `images` table: lets operators list and delete uploads. Deleting an image would break emails already sent, which is the one thing this feature exists to prevent. Without delete, a content hash needs no table and dedupes for free. Uploads are still recorded in the audit log.

## Consequences

- `LIVERY_IMAGES_URL` has to stay the same forever: it's baked into sent emails. Production refuses to start without it, if it isn't https, or if the images bucket is the bundle bucket.
- Nothing is ever deleted from the images bucket. If storage or abuse becomes a problem, add per-Workspace quotas rather than deletion.
- R2 doesn't store `Cache-Control` on these objects (`R2Bucket.put` sends only the content type), so long caching comes from a Cloudflare cache rule on the images domain (runbook, step 4).
- The editor warns about an image URL outside `hostedAt` (`GET /v1/images`), because Livery can't keep it online.
