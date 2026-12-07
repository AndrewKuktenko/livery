# Embed keys are created signed in, and Livery keeps only the public key

(Superseded by ADR 0106: the embedded editor is removed, and Embed keys with it. Existing keys stop working.)

An Embed key is an Ed25519 key pair the platform's backend signs Editor tokens with (spec #26). `POST /v1/embed-keys` generates the pair with `node:crypto` (`apps/api/src/embed-keys.ts`), returns the private key once as PKCS#8 PEM, and stores only the key ID (`ek_` and 16 random bytes, the token's `kid`), the public key (SPKI PEM), its name and the Member who made it in `embed_keys`. Nothing Livery stores can sign a token, so a database leak can't forge one. Revoking sets `revoked_at` once; the row stays, listed as revoked, and no route clears it (a second revoke is 409 `already_revoked`).

Issue #36 also asked for `livery embed-key create`, which would mint a key with a CLI key. ADR 0011 says no API key can create keys, so a leaked CLI key can't mint more, and an Embed key is a stronger credential than a CLI key: whoever holds it can sign in as any Tenant editor. We keep ADR 0011. Creating and revoking Embed keys and changing the allowed embed origins need a signed-in Admin or Owner (`requireSignedIn()` plus the new `manageEmbedding` permission); an Admin's or Owner's CLI key may read them. The CLI ships `livery embed-key list`, and `livery embed-key create` answers the API's 403 by pointing to the dashboard's Embedding page. The origins are gated the same way: an agent that could add its own origin could mount the editor where it likes.

Allowed embed origins live in `embed_settings` (`apps/api/src/embed-settings.ts`). Each is `https://host[:port]` with no path, query, fragment or credentials, stored as `URL.origin` writes it. `http://localhost[:port]` and `http://localhost:*` (any port) pass only on the dev API (`AppDeps.allowLocalhostEmbeds`, set by `dev.ts`), so a production Workspace can't be framed from a developer's machine.

(Superseded in part by ADR 0068: Embed keys and the allowed embed origins are the Account's, in `account_embed_keys` and `account_embed_settings` at `/v1/accounts/{accountId}/embed-keys` and `/embed-settings`, made by its signed-in Owners and Admins on the Account's Embedding page. Creating them signed in, and keeping only the public key, still hold.)

## Considered options

- **Let an Admin's CLI key create Embed keys**, as the issue asked: convenient for setup scripts, but it reopens what ADR 0011 closed, for the most powerful key Livery issues.
- **Livery keeps the private key and signs tokens through an endpoint**: no key handling for the platform, but Livery would then hold a secret that signs as any Tenant editor, and the platform's backend would call Livery on every editor mount.
- **Delete revoked keys**: a shorter list, but the audit log and future token-verification errors would name keys that no longer exist, and a revoked key could never be told apart from one that never was.

## Consequences

- Editor tokens (#28) are verified against `embed_keys` by the token's `iss` (the Workspace) and `kid`; a revoked key verifies nothing.
- Every write here is in the audit log through `recordWrites`. The request body (`name`, `allowedOrigins`) is recorded; the response, which holds the private key, never is.
- A platform that loses the private key creates a new Embed key and revokes the old one; there is no way to show it again.
