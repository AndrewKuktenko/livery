# Bundles are trusted through a signed manifest, and one snapshot format serves cache and CLI

Publish signs the bundle manifest, not the bundle. The manifest is `{ format, workspace, version, sha256, keyId, signature }`; the Ed25519 signature covers `manifestSigningPayload()` in `@livery/contract/signing` (format, Workspace ID, Version number and the bundle file's SHA-256; the manifest also carries `workspace`, see ADR 0014), and the SDK checks the bundle file's exact text against that hash. One signature per Version is enough to vouch for any size of bundle, and the API and SDK share the payload definition, so they can't drift. `recordVersion()` in `apps/api/src/versions.ts` signs it, so publish and rollback sign the same way, and writes it to the bundle store under `manifests/{number}-{sha256}.json` (the hash in the key stops two racing publishes for one Version number from overwriting each other's manifest). `GET /v1/bundle` serves it as stored and never signs anything itself.

The API's key is `LIVERY_SIGNING_KEY`, an Ed25519 private JWK whose `kid` is the key ID (`pnpm --filter @livery/api signing-key` makes one). The SDK trusts a fixed map of key ID → public key: `LIVERY_PUBLIC_KEYS` built into `liverymail`, or `publicKeys` passed explicitly for a local or self-hosted API. A manifest under an unknown key ID is rejected. Rotation means shipping an SDK release that has the new key alongside the old one, then switching the API's key.

The SDK's disk cache and `livery snapshot` write the same `BundleSnapshot` file: `{ manifest, bundle }` where `bundle` is the bundle file's text. Whatever loads it re-verifies the signature and hash, so a corrupt or tampered cache file is just a cache miss, and a snapshot works with no network.

## Considered options

- Signing at serve time: needs no stored manifest, but then whatever serves the manifest holds the key on the hot path, and the spec puts signing in the publish pipeline.
- A signature column on `versions`: one less store read on a 200, but it needs a migration, and the spec keeps the signed bundle in R2.
- Signing the bundle file itself: the SDK checks the file's hash either way, and a signature over the small manifest lets the SDK reject a bad Version before downloading its bundle.

## Consequences

- `LIVERY_PUBLIC_KEYS` is empty until the production key exists (#21). Until then, every SDK must be given `publicKeys`; without it, nothing verifies.
- The API refuses to start against `DATABASE_URL` without `LIVERY_SIGNING_KEY`. With neither set (`pnpm dev`) it uses a throwaway key and prints its `publicKeys`.
- `GET /v1/bundle/files/{sha256}` must return the stored bytes exactly (today it re-serializes `JSON.stringify` output, which round-trips). An R2 implementation must stream the object unchanged.
- Replays (another Workspace's genuine bundle, or an older genuine Version) are closed by ADR 0014: the signed payload now includes the Workspace ID, and the SDK refuses a Version that isn't newer than the one it holds.
