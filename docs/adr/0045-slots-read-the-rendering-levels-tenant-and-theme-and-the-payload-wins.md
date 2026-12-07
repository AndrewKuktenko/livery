# Slots read the rendering level's Tenant and Theme, and the payload's own keys win

A platform integrating Livery found that the Layout couldn't print the Tenant's name (it used `theme.senderName`, tying the header to the From name) and that Slots couldn't read the Theme or the Tenant at all, so every Template's payload had to carry the building's name. ADR 0003 kept `theme` out of Slots to keep Tenant-written Liquid away from compile-time logic. Reading values isn't logic, so we relax it: every Slot (subject, body, any Slot a Layout places, and Element Slots and URLs of Body designs) can read `tenant.name`, `tenant.externalId` and `theme.<field>`, and the Layout can read `tenant.*` beside `theme.*`.

They come from the bundle entry that renders, the same way the sender fields and the `timeZone` global (ADR 0031) do:

- **At send.** `@livery/render` passes the entry's resolved Theme and its Tenant as the `theme` and `tenant` globals, beside `locale` and `timeZone`. The Theme was already in every entry. Tenant entries now carry the Tenant's `name` (its external ID is the entry's key). Liquid still runs only in `@livery/render`.
- **In the Layout, at publish.** Compile adds `tenant` to the Layout's scope beside `theme` and `slot`, so the Layout can branch on it like a Theme field. Tenants still share one MJML compile unless the Layout reads `tenant`.
- **Group and Workspace emails have no Tenant.** `tenant.name` and `tenant.externalId` are empty strings there: in the Workspace's email, for a Tenant the bundle doesn't have, and when a Tenant's email fails and its Group's renders. Strings, not undefined, so strict renders and the publish checks pass, and `{{ tenant.name | default: theme.senderName }}` works. We left out `group.name`: nothing asked for it yet.

**A payload's own top-level `tenant` or `theme` wins.** LiquidJS looks a name up in the data before the globals, so a Template whose payload already has a `tenant` key reads it as before, and nothing published changes meaning. Publish checks and the variable pickers follow the schema: when it declares top-level `tenant` or `theme`, paths under it are the payload's to judge and the pickers don't offer Livery's. Otherwise `tenant.name`, `tenant.externalId` and each Theme field count as declared, and anything else under them (`tenant.phone`) gets the usual "schema doesn't declare" finding.

(Superseded by ADR 0069: there are no Tenants to read, so `tenant.*` is gone; Slots read the Workspace details as `workspace.*` (ADR 0056) and the Theme as `theme.*`, and a payload's own top-level `workspace` or `theme` still wins.)

## Considered options

- **Refusing `tenant` and `theme` as top-level schema names at push.** No silent shadowing, but multi-tenant platforms often send a `tenant` object already, and their first push would fail for a name they chose before Livery did.
- **Livery's values winning over the payload.** The SDK would need each Template's schema, or a flag per Template in the bundle, to avoid changing what existing Slots print.
- **Baking the values into each Slot's Liquid at publish.** No bundle change, but the allowlist has no `assign`, and the payload-wins rule would need generated Liquid around every Slot.

## Consequences

- A bundle published before this has no Tenant `name`: the SDK reads it as an empty string, and `tenant.externalId` still works. An SDK from before this ignores the new field and prints all of these blank, though its publish checks (run by the API) pass. Upgrade the SDK before the Slots use them.
- The name is the one at the last publish: renaming a Tenant is a change to publish (its row is already in each Version's Source), and a Scoped publish keeps the published name.
- Payload keys the schema doesn't declare still shadow at send. A payload spreading a context object with a `tenant` key changes what `{{ tenant.name }}` prints, and the checks can't see it.
- A push that removes a schema's own `tenant` still hits `variables_in_use` (schema-changes.ts compares the schemas, not Livery's names). A push that adds one while Slots read Livery's `tenant.name` isn't refused: from then on those Slots read the payload's.
