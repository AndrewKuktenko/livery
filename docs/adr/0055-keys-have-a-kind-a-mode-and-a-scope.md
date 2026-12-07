# Keys have a kind, a mode and a scope

Until v3 Livery had two API keys, both a Workspace's: an SDK key (`lv_sdk_<workspace>_…`) that reads published Bundles, and a CLI key (`lv_cli_<workspace>_…`) that carries its Member's Role. v3 adds Accounts (ADR 0048), sending from Livery itself, and safe development. So every key now has three things, stored as columns of `api_keys`:

- **kind**: `send` (today's SDK key, which will also send with `POST /v1/send`) or `developer` (today's CLI key: draft, push, request a publish).
- **mode**: `live` or `test`. A test key never delivers to a real inbox; until sending lands, the two modes do the same.
- **scope**: `workspace` or `account`, with `scope_id` the Workspace's or the Account's ID. `account_id` is always set (a Workspace key's is its Workspace's Account), and `workspace_id` only for a Workspace key; a check constraint keeps the three consistent.

The text says the first two and the scope's ID in the clear: `lv_<mode>_<kind>_<scope id>_<secret>`, such as `lv_live_send_<workspace id>_…`. Better Auth still verifies it (prefix, 64 letters, SHA-256), with one configuration per kind and `referenceId` mapped to `scope_id`; the extra columns are declared to it as plugin fields, and keys are made, listed, rotated and revoked through its adapter, as ADR 0048 says. The migration turns old rows into Workspace live keys of the matching kind, so `lv_sdk_` and `lv_cli_` keys keep working.

## Naming the Workspace

A Workspace key works in its own Workspace, as before; if `?workspace=` names another, it's refused (403 `workspace_mismatch`). An Account key names a Workspace of its Account on each call, by ID or slug: `?workspace=` (as `GET /v1/bundle?workspace=` and the bundle files do), or the `livery-workspace` header for developer tools. Without one it gets 400 `workspace_required`; a Workspace of another Account, or none at all, gets 403 `workspace_not_in_account`, looked up inside `withAccount()` so another Account's Workspaces are invisible. An Account developer key acts as its person only while they are an Owner or Admin of the Account (their Account membership is the key's member, ADR 0048); take that role away and the key stops.

The SDK takes `workspace` for an Account send key and sends it on every request. ADR 0014 still holds: named by ID, only Bundles signed for that Workspace are accepted; named by slug, which the signed manifest doesn't carry, the first Bundle accepted fixes the Workspace and every later one must match. The disk cache keeps one file per key and Workspace named.

## Who makes them

Managers make a Workspace's keys and manage every key of it; anyone else manages only their own developer keys (ADR 0023, as amended: only Managers make them). An Account's Owners and Admins make Account keys (`/v1/accounts/{id}/keys`), and see, rotate and revoke every key in the Account (a developer key is rotated only by its own person), its Workspaces' included, with when each was last used (Better Auth's `lastRequest`, set on every verification). Making a key still takes a signed-in person.

## Considered options

- **Keep `configId` as the only type** (`sdk`, `cli`, plus new ones such as `account_send_test`): no migration, but six configurations and every rule reading a compound name.
- **Say the scope in the text** (`lv_live_send_acct_<id>_…`): the SDK could tell an Account key without asking, but the text the ticket fixed is `lv_<mode>_<kind>_<scope id>_<secret>`, and the API, which answers `workspace_required`, already says so.
- **Account keys as one key per Workspace, fanned out**: no Workspace to name per call, but every new Workspace would mint keys and a platform would hold hundreds of secrets.

## Consequences

- Send keys and developer keys replace "SDK key" and "CLI key" in the editor, the SDK, the CLI and the Render server's messages; the old text keeps working.
- The Render server renders with Workspace send keys; an Account send key there needs the request to name its Workspace, which comes with `tenant` becoming `workspace` in `POST /v1/render`.
- `POST /v1/send` (to come) reads `mode` from the send key's principal to keep test keys out of real inboxes.
