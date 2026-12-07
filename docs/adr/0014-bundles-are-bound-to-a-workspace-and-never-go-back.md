# Bundles are bound to a Workspace, which the SDK reads from its API key, and never go back a Version

ADR 0008 left two replays open to someone who controls the bucket or CDN: serving another Workspace's genuinely signed bundle, or an older genuine Version of the right Workspace. Both are now refused.

The manifest carries `workspace` (the Workspace ID), and `manifestSigningPayload()` signs it with the format, Version and hash. The SDK learns which Workspace to expect from its API key: every key is created with the prefix `lv_sdk_<workspace id>_` (or `lv_cli_<workspace id>_`), set per key through Better Auth's `prefix` on `createApiKey` in `apps/api/src/auth/better-auth.ts`. `apiKeyPrefix()` and `apiKeyWorkspace()` in `@livery/contract/api-key` build and read that form. A manifest signed for any other Workspace is rejected with `BundleRejectedError`, from the network and from the disk cache. A key without a Workspace in it is refused before any request, and every render reports it as a `NoBundleError`.

The live SDK also refuses a manifest whose Version is not higher than the one it holds (a different bundle under the same number counts as a replay too). Rollback publishes a new, higher Version (ADR 0005), so no legitimate update ever goes back. After a restart, the bundle in the disk cache sets the floor.

Snapshot mode has no key, so it trusts the snapshot for whichever Workspace signed it. The developer picked that file, and `livery snapshot` wrote it with their own key.

## Considered options

- A required `workspace` option on `createLivery()`: explicit, but every app would configure two values that must agree, and getting them wrong looks like an outage. The key alone already identifies the Workspace to the API, so it can identify it to the SDK too (a Sentry DSN works the same way).
- Trusting the API's word for the Workspace (a response header): the manifest route reads from the same store an attacker would control, and a CDN in front of it could rewrite headers.
- Pinning the Workspace from the first manifest seen (trust on first use): an attacker who serves the first poll wins.

## Consequences

- API keys are longer (44-character prefix) and their Workspace ID is visible in them. Workspace IDs aren't secret; the signed manifest names it anyway.
- `maximumPrefixLength` on both Better Auth key configurations is raised to fit the prefix. Key types are still told apart by `lv_sdk_` / `lv_cli_` before verification (ADR 0010).
- Keys made before this change (none outside tests) have no Workspace and stop working with the SDK; reissue them.
- A Workspace whose Version numbers restart (a wiped database) won't be picked up by a running SDK, or by one with a cached bundle, until the new numbers pass the old ones or the cache is cleared. That only happens in development.
