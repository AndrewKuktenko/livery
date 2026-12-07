# Livery for developers

The editor is for the people who design and send emails. This page collects what's there for developers: code, keys, the API, and the features the editor deliberately doesn't show. The words have the meanings in [GLOSSARY.md](../GLOSSARY.md).

## Keys

Every call to the API carries a key as a Bearer token. A key has a kind, a mode and a scope (see [ADR 0055](adr/0055-keys-have-a-kind-a-mode-and-a-scope.md)):

- **Send keys** (`lv_live_send_…`, `lv_test_send_…`) render and send, and read published Bundles. They belong in your app.
- **Developer keys** (`lv_live_developer_…`) draft, push and ask for a publish, with their person's Role. They belong in the CLI, MCP and scripts.
- **Workspace keys** work in one Workspace; a Manager makes them on Settings → Keys. **Account keys** work in every Workspace of the Account and name the one they mean on each call, by its ID or slug; an Owner or Admin makes them on Account → Keys. With an Account key, name the Workspace with `?workspace=`, the `livery-workspace` header, or `workspace` in the body of `POST /v1/send`. Without one, the API answers 400 `workspace_required`.
- **Test keys** never deliver to a real inbox: what they send lands in the Workspace's Test inbox (in the editor, Sent › From test keys).

The whole API is described at `/openapi.json` (OpenAPI 3.1).

## Sending from your app

`POST /v1/send` with a send key and `{ "email": "booking.confirmed", "to": "ada@example.com", "data": { … } }` renders the published email and sends it by the Workspace's Sending method: Livery's own sending, or the provider you connected. Each email's page in the editor has a "Send from your app" panel with this call in curl, Node, Python and PHP, filled in for that email. Every send is in the Sent log for 30 days.

To send through your own code instead, render with the SDK or the Render server below.

## The SDK

[`liverymail`](../packages/sdk/README.md) renders published emails in your Node process and sends them through a send adapter ([SMTP](../packages/send-smtp/README.md), [Mailgun](../packages/send-mailgun/README.md), [Amazon SES](../packages/send-ses/README.md), [Resend](../packages/send-resend/README.md), [SendGrid](../packages/send-sendgrid/README.md) or your own). Recipient data never leaves your process. With an Account send key, make one SDK per Workspace: `createLivery({ apiKey, workspace: "maple-court" })`.

It's also where Templates are defined in code (`defineTemplate`), with typed variables.

## The Account's fields

An Account's Owners and Admins define fields once (Account › Fields in the editor, or `/v1/accounts/{accountId}/fields` with an Account developer key): a name, a type (`text`, `number`, `date` or `link`), an example and a key such as `move_out_date`, which never changes. Every email of every Workspace can read them as variables, and your app sends them in `data` with any email; an email that doesn't read one ignores it ([ADR 0107](adr/0107-fields-an-accounts-own-and-one-word-for-them.md)).

- `GET /v1/templates` answers `{ templates, accountFields }` and `GET /v1/templates/{key}` adds `accountFields`: `{ key, name, type, example }` each. They are never part of an email's own schema, so don't copy them into a `PUT` of one. The MCP's template tools return them the same way.
- An email pushed from code may declare an Account key (to type it in your app) only with the Account's type. Another type is refused with 409 `account_field`, naming the field, and a list or an object is always refused.
- Creating a field can answer 400 `invalid_key` (a key that doesn't start with a letter, has other characters than letters, digits and underscores, or is `theme`, `workspace`, `item` or `forloop`; one over 60 characters is refused as an `invalid_request`) or 400 `invalid_sample` (an example that isn't of the type, or none for a `number`, `date` or `link` field, which must have one; a change of type or example is checked the same way).
- A key the email's own schema declares wins: its sample's value, not the Account's example, is used in publish, previews and test sends.
- An email made in the editor, or a common email, can't declare an Account key: the write is refused with 409 `account_field`.
- Creating an Account field whose typed key a Template or Starter already declares is refused (409 `field_in_use`, naming it), unless that Template is from code with the same type. Changing a field's type or removing it while anything reads it is refused the same way, with `uses` listing where.
- Publish, previews and test sends use the Account's example for a field the email's own schema doesn't declare, as it is when you publish. A Version doesn't hold them, so changing an example makes no email "changed".

## The CLI

[`@liverymail/cli`](../packages/cli/README.md) is the `livery` command: `login`, `push` (your Templates file), `status`, `preview`, `request-publish`, `snapshot` and `mcp`. With an Account developer key, pass `--workspace <id or slug>` or set `LIVERY_WORKSPACE`.

## MCP

Agents build, draft and preview emails through the same tools two ways: `livery mcp`, a local MCP server for a coding agent ([CLI README](../packages/cli/README.md#livery-mcp)), and `https://<livery>/mcp` for a hosted assistant such as Claude or ChatGPT, signed in with OAuth ([repository README](../README.md#connect-a-hosted-assistant)). Agents draft and ask; a person publishes.

## Snapshots for CI

`livery snapshot` writes the published Bundle with its signature to a file, and `createLivery({ snapshot, strict: true })` renders from it with no network. See [Snapshots for CI](../packages/sdk/README.md#snapshots-for-ci).

## A Workspace for each client

A platform makes a Workspace per client with `POST /v1/workspaces` and an Account developer key, and can invite the client's manager to it in the same call (see the [repository README](../README.md#make-a-workspace-for-each-business-you-serve)). The client's people sign in to Livery and edit their emails in its dashboard, with the Role they were invited with; Livery has no editor to mount in your own product ([ADR 0106](adr/0106-the-embedded-editor-is-removed.md)).

## A common email's languages

An Account writes a common email in other languages beside its English, once, and every Workspace's copy gets them when it publishes, Locked blocks included ([ADR 0122](adr/0122-the-account-writes-a-common-emails-languages.md)). Its Owners and Admins do it on the email's page in the Account area, or through the API, signed in:

- `PUT /v1/accounts/{accountId}/common-templates/{id}/texts/{slot}/{locale}` with `{ "value": "…" }` writes one text of the draft in that locale; `DELETE` on the same path, or an empty value, removes it. `slot` is `subject`, `preheader` or one of the design's Element Slots (`el_title.text`). The same routes without `{locale}` write the English.
- The locale is one a recipient's can resolve to, such as `fr` or `pt-BR`: `en-US`, `en`, an alias such as `fre` and a code that names no language are refused with 400 `invalid_request`.
- `DELETE /v1/accounts/{accountId}/common-templates/{id}/languages/{locale}` removes all of a language's text from the draft. Workspaces lose it at the next publish.
- `GET …/common-templates/{id}` answers the draft with `translations`, `{ "fr": { "subject": "…", "texts": { "el_title.text": "…" } } }`, absent while the email is in English alone.
- `POST …/preview` and `POST …/test` take an optional `locale`, and render that language with the English wherever it has no text.
- English comes first: publishing a draft where another language has a text the English lacks is refused with 422 `missing_default_locale`, and no Workspace gets it.
- In a Workspace, `GET /v1/templates/{key}` lists the Account's languages as `common.languages`, and the copy's text is at each locale's Slot paths like any email's. A Workspace's write to a Locked block's Slot is refused in every locale (409 `locked`).

An Account's Saved sections and the Starters made from a common email hold English only.

## The Render server

For apps that don't run Node: `POST /v1/render` renders a published email with your recipient's data, as the SDK does, hosted by Livery or self-hosted from the Docker image. With an Account send key, the body names the `workspace`. See [docs/render-api.md](render-api.md), with examples in curl, Python, Ruby, PHP and Go.

## Custom Layouts

Every email sits in its Workspace's Layout, written in MJML. The default one is a shell: the email's head and the Theme's background around one section that holds the design, which owns the whole email, logo and footer included ([ADR 0049](adr/0049-a-body-design-owns-the-whole-email-and-binds-its-elements-to-the-theme.md)). A custom Layout can draw a header and footer of its own around every email of the Workspace. The editor doesn't edit it.

- `GET /v1/layout` reads it, drafts included, as `{ "mjml": "…" }`.
- `PUT /v1/layout` with `{ "mjml": "…" }` replaces it, as a draft.
- It's MJML with Liquid that runs at publish ([ADR 0003](adr/0003-layout-liquid-runs-at-publish.md)): `{{ theme.<field> }}` for the Theme, `{{ workspace.<field> }}` for the Workspace details and `{{ slot.<name> }}` for Slots. It must place `{{ slot.body }}` alone in an `<mj-text>` inside an `<mj-column>`, where the design goes.
- A Member publishes it with `POST /v1/publish` and `{ "only": { "layout": true } }`, or with everything else (no `only`). The publish checks compile it with every email first.

## Shared Slots

A Shared Slot is a Slot of the Layout rather than of one Template, such as a localized legal line the Layout prints under every email ([ADR 0044](adr/0044-shared-slots-belong-to-the-layout-and-merge-into-each-template-at-publish.md)). Every Template that has no Slot of the same name reads it. The editor doesn't show them.

- `GET /v1/layout/slots` reads them as resolved per locale, drafts included.
- `PUT /v1/layout/slots/{slot}/{locale}` with `{ "value": "…" }` drafts one locale's value (Liquid); `DELETE` on the same path removes it. The name can't be `subject` or `body`, and every Shared Slot needs an en-US value.
- A custom Layout places it as `{{ slot.<name> }}`. It publishes with the Layout (`{ "only": { "layout": true } }`).
