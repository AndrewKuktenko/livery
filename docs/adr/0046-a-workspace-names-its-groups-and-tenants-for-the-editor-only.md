# A Workspace names its Groups and Tenants for the editor only

Operators testing the editor read "Group" and "Tenant" as jargon: a hotel platform says brands and hotels, a retailer regions and stores. A Workspace setting, `levelNouns` (`PATCH /v1/settings`, Admins and Owners signed in, beside `agentsMayPublish`), holds the words the editor uses instead, singular and plural: `{ group: { one: "Brand", many: "Brands" }, tenant: { one: "Hotel", many: "Hotels" } }`. Null is the editor's own words. It's a column on `workspace_settings` (`level_nouns`, jsonb), read with the other settings.

The words are display only. They appear where the operator dashboard names a level to a person: the sidebar ("Brands & Hotels"), the level bar ("All hotels (Stayline)", "Hotel: Harbor Lodge"), Groups & Tenants, field chips and banners. Everything else keeps the glossary's terms: the API, the SDK, the CLI, the MCP tools, routes and query parameters (`?tenant=`), error messages, the audit log's stored rows, the docs, and code. So nothing a developer or an agent reads changes meaning, and two Workspaces with different words still share one API.

(Superseded by ADR 0069: with Groups and Tenants removed there are no level words, and `level_nouns` is dropped.)

## Considered options

- Rename Group and Tenant in the glossary: the right words differ per platform, so no rename fits everyone.
- A per-Member preference: the words are the platform's, the same for everyone in its Workspace.
- Use the words in the embedded editor too: a Tenant editor sees their own level by name and rarely the kind, so it isn't needed yet.

## Consequences

- The glossary check still runs on code and docs; the words live in data, so it never sees them.
- A Workspace that sets odd words sees odd words; nothing breaks, since every route still takes the glossary's terms.
