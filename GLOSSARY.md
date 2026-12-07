# Livery

Livery is a rendering layer for transactional email: operators edit branding and copy, developers keep their code and their sender. These terms are used everywhere: in the code, the API, the SDK, the docs and the UI. `pnpm check` fails on the avoided words (see `glossary-allowlist.txt` for deliberate exceptions).

## Structure

**Account**:
Who owns Workspaces and pays for them: a person, a company or a platform. Signing up creates one, named with the name the sign-up form asks for ("Your name or your business's name"), with them as its Owner and a first Workspace of the same name. Its Owners and Admins see and manage every Workspace of it and create more; everyone else works only in the Workspaces they're invited to (see `docs/adr/0048-accounts-own-workspaces-and-account-rows-are-isolated-by-the-account-id.md`). Better Auth's own "account" table is `credentials`.
_Avoid_: organization, tenant, company

**Workspace**:
One space of emails inside an Account, with its own Templates, Theme and Members: a single brand, or one of a platform's clients, such as a building. Everything else belongs to exactly one Workspace, and nothing is overridden below it (see `docs/adr/0069-a-workspace-is-the-only-level-and-locks-go-with-the-levels.md`).
_Avoid_: brand, org, organization, client, tenant

**Slug**:
A Workspace's short readable name in the API, its name in lowercase words (`maple-court`), unique within its Account (`maple-court-2` when taken). An Account key names a Workspace by its ID or slug, and built-in sending sends from `<slug>@` until a Sending domain is verified. A Manager changes it; the editor calls it the "Workspace ID for developers" (see `docs/adr/0062-a-workspace-slug-is-its-name-in-words-unique-within-its-account.md`).
_Avoid_: handle, workspace key

**Workspace field**:
One of a Workspace's own values: its name, address, phone, email and website, plus the ones its Account adds (such as Office hours, added on Account › Fields under "Filled in by each workspace"), which every Slot reads as `workspace.<key>`. One value per Workspace, unlike an Account field. Edited on Settings › Fields (Settings › Details until ADR 0107), and published like drafts from there, except the name, which every publish reads as it is (see `docs/adr/0056-workspace-details-are-drafts-every-slot-reads-as-workspace.md`, `docs/adr/0070-a-new-workspace-starts-with-nothing-waiting-and-an-email-publishes-alone.md`).
_Avoid_: profile, contact info, company info

## Content

**Template**:
One kind of email: a key (for example `booking.confirmed`), a variable schema and a sample payload. Developers define it in their own code (`livery push`), or a person creates it in the editor with New email, where its schema and sample are its fields. Its source (`code` or `editor`) says which; a push takes a Template over from the editor, and the editor shows a pushed one's fields read-only. The editor calls it an email, by a display name kept apart from its key.
_Avoid_: email type, message

**Field**:
The editor's word for a variable, such as First name, an order number, a date or a link (see `docs/adr/0100-a-variable-is-a-detail-to-a-manager.md`, which called it a detail, and `docs/adr/0107-fields-an-accounts-own-and-one-word-for-them.md`). One of a Template made in the editor has a name, a type (text, number, date or link) and an example value, written into the Template's schema and sample. A common email's are written into its draft and reach each Workspace's copy with its next revision (`docs/adr/0105-a-common-email-has-details-of-its-own.md`). A person inserts one into the email's text with Insert a field, as a chip; the Account's fields and the Workspace's own (its phone, its address) are offered beside the email's. A date field goes in as a date people read (`{{ key | format_date: "long" }}`), and its chip's menu sets its style; a field written with filters is still a chip (see `docs/adr/0111-a-date-field-goes-in-as-a-date-people-read.md`). Developers' docs keep variable, schema and sample.
_Avoid_: detail, personal info, personal detail, merge tag, placeholder

**Account field**:
A field its Account defines once, at Account › Fields under "Sent by your app with each email": a name (Move-out date), a type, an example and a key (`move_out_date`) that an Owner or Admin types or takes from the name, and that never changes. Every email of every Workspace has it besides its own fields, common emails and emails pushed from code included, and the app sends it with any email (an email that doesn't read it ignores it). Renaming it or changing its example applies to every email at once; changing its type or removing it is refused while an email, Starter, section or common email reads or declares it. An email's own field can't take an Account's key, and a code push may declare one only with the same type. The Template API lists them as `accountFields`, apart from the email's own schema (see `docs/adr/0107-fields-an-accounts-own-and-one-word-for-them.md`).
_Avoid_: global field, shared field

**Starter**:
A design an email starts from in New email's gallery: built in (Blank, Welcome, Receipt, Newsletter, Password reset and Booking confirmation, in `@livery/compile`), saved by a Workspace from one of its emails with Save as template, or saved by its Account for every Workspace, its subject, text and fields included. Making an email copies the Starter; neither changes the other afterwards. Blank's instruction text ("Write your message here.") refuses a publish until someone writes their own (see `docs/adr/0084-a-starters-instruction-text-holds-a-publish-back-and-never-a-preview.md`). The editor calls a saved Starter a template, and lists the Account's under Common emails as "Starting templates", beside the common emails they differ from.
_Avoid_: preset, blueprint

**Common Template**:
An Account's Template, designed once in the Account area and published to all of its Workspaces or the ones ticked. Each Workspace gets a copy under the same key, which sends it with that Workspace's own Theme and fields. A copy uses the Account's email (mode `common`, "Using <Account>'s email") and takes each new revision (the Account's numbered publish of it, its own count, not a Workspace's Version) at once, until someone in the Workspace changes it (`own`, "Your version"); after that the Account's updates never overwrite it, and the Workspace chooses Use theirs or Keep mine (see `docs/adr/0060-a-common-template-is-copied-into-each-workspace-which-uses-it-or-makes-its-own.md`). The Account writes it in other languages beside the English, once, and every copy gets them with it; a Workspace can change their text on its copy, and can't add a language of its own (see `docs/adr/0122-the-account-writes-a-common-emails-languages.md`). The editor calls them common emails; the Account's Starters sit below them as "Starting templates" (see `docs/adr/0075-an-invitation-link-joins-in-one-step-and-owners-delete-the-account.md`).
_Avoid_: shared email, global template, master email

**Locked Element**:
An Element of a Common Template that its Account's Admins Locked ("Workspaces can't change this"): no Workspace's write changes, moves or removes it, what it holds or its text, and every copy, `common` or `own`, sends it as the newest published revision has it (see `docs/adr/0067-locked-elements-are-the-accounts-in-every-copy-and-come-from-its-newest-revision-at-compile.md`), in each language the Account wrote it in and in English to every other reader (see `docs/adr/0122-the-account-writes-a-common-emails-languages.md`). The editor shows it as a block with a small lock.
_Avoid_: frozen block, protected element

**Layout**:
The shared wrapper around every email of a Workspace, written in MJML. The default one is a shell: the email's head and the Theme's background around one section, the card, at the Theme's width, in its card colour and frame, that holds the body, since a Body design owns the whole email, logo and footer included. A Workspace that never wrote a Layout of its own follows the default one as it changes. A custom Layout (developer docs) can draw a header and footer of its own around it (see `docs/adr/0049-a-body-design-owns-the-whole-email-and-binds-its-elements-to-the-theme.md`, `docs/adr/0081-the-brand-sets-the-cards-colour.md`).
_Avoid_: wrapper, master template

**Theme**:
A Workspace's brand fields: logo, colours, fonts, the link style (a Text's links' colour and underline, see `docs/adr/0095-the-brand-sets-the-link-style.md`), the email's width and the card's frame (its corners, border, padding and the page shown around it, beside it too on a screen narrower than the card and that space, see `docs/adr/0109-an-email-can-keep-its-design-on-phones.md`), header image, footer, sender name, sender address, reply-to and the time zone dates show in (see `docs/adr/0031-dates-render-in-the-themes-time-zone.md`, `docs/adr/0088-the-brand-sets-the-emails-width-and-the-default-layout-follows-the-default.md`, `docs/adr/0090-the-brand-frames-the-card-and-a-box-can-sit-outside-it.md`). An Element's colour can be bound to one of its colours (`theme.primaryColor`), and a logo Element shows its logo, so a Theme change reaches every email bound to it at the next publish.
_Avoid_: branding, brand kit, style

**Brand**:
The editor's word for the Theme, as managers see it: the logo, colours, links, font, the email's width, the card's frame, sender name, sender address and reply-to. The Theme's header image and footer aren't shown (they're Elements of each design), and the time zone is on Settings. In code and in the API it stays the Theme.
_Avoid_: (in code and the API) brand; say Theme

**Account Theme**:
The logo, colours, font and sender an Account's new Workspaces start with: creating a Workspace copies it into the Workspace's Theme as drafts, and nothing links them afterwards. Its Owners and Admins edit it on Account › Brand, which the editor calls the Account brand (see `docs/adr/0063-an-accounts-theme-is-copied-into-each-new-workspace.md`).
_Avoid_: (in code and the API) account brand, default brand

**Slot**:
An editable block of copy in a Template, written in Liquid, with a separate value for each locale.
_Avoid_: block, region, section

**Shared Slot**:
A Slot that belongs to the Workspace's Layout rather than to one Template, such as a localized footer line: written once per locale, and used by every Template that has no Slot of the same name. A developer feature (the developer docs); the editor doesn't show it (see `docs/adr/0044-shared-slots-belong-to-the-layout-and-merge-into-each-template-at-publish.md`).
_Avoid_: global Slot, Layout Slot, common Slot

**Body design**:
A Template's email arranged from Elements in the designer, in place of the classic `body` Slot: in the default Layout it owns the whole email, its logo and footer included (see `docs/adr/0049-a-body-design-owns-the-whole-email-and-binds-its-elements-to-the-theme.md`). A Workspace has one for a Template or none. The designer is the editor's only one: a Template with no design opens with one made from its `body` Slot. On phones it is fitted to the screen by Livery's phone rule, or kept as designed (see `docs/adr/0109-an-email-can-keep-its-design-on-phones.md`).
_Avoid_: canvas, drag-and-drop template, layout (the Layout is the shared frame around it)

**Element**:
One piece of a Body design: logo (the Theme's logo, or an image of its own), text, button, image, divider, spacer, social (a row of linked icons), html (HTML written by hand, which may run nothing), section, columns (2 to 4), conditional, repeat or synced (a Saved section kept in sync). Each has a stable ID (`el_…`), and its text, button label, image alt or HTML is an Element Slot, a Slot named `{elementId}.{prop}` such as `el_a1b2c3.text`.
_Avoid_: block, module, component (in the UI and docs); "section" names only the section Element and a Saved section

**Section** (Element):
An Element that is a full-width band of a Body design with its own background colour or image, corners, border and padding, holding one list of Elements: a hero photo with the building's name over it, a tinted box of opening hours. The editor calls it a Box, so its name doesn't clash with a Saved section. It can hold columns, each a row of it, but no section, and columns hold neither: email nests no deeper (see `docs/adr/0091-a-box-holds-columns-and-columns-have-a-row-look.md`). One at a design's top level can be outside the card, on the page: the card ends above it and starts again below (see `docs/adr/0090-the-brand-frames-the-card-and-a-box-can-sit-outside-it.md`). One with a colour and no margin or picture that starts or ends the card reaches the card's edge there (see `docs/adr/0110-a-band-at-the-cards-top-or-bottom-reaches-its-edge.md`). Not the Layout's `<mj-section>`s, which a section (like columns) splits around itself (see `docs/adr/0042-a-body-design-takes-the-place-of-the-layouts-body-text-and-its-columns-split-the-section.md`).
_Avoid_: container, hero, block

**Saved section**:
A named set of Elements, with their text, that a Workspace (or, for its common emails, an Account) saves once ("My footer") and puts into any of its emails: as a copy, which is the email's own from then on, or synced, where the design holds one synced Element and shows the section as it is wherever the email publishes. Changing a synced section changes every email holding it, once its publish (which publishes them together) puts it live. A Workspace's is a draft like any other (`sections/{id}`); an Account's goes into each common email's revision as Locked Elements when it publishes. The editor calls it a section (see `docs/adr/0066-a-saved-section-is-a-draft-its-synced-elements-show-at-compile.md`, `docs/adr/0079-an-accounts-sections-are-locked-in-each-common-emails-revision.md`).
_Avoid_: block, module, snippet, partial

**Repeat** (Element):
An Element that shows the Elements it holds once for each item of a list in the payload, such as the nights of a stay or the lines of an order: the list is an array the Template's schema declares, and inside it text and URLs read the item as `{{ item.name }}`. It shows at most its limit of items (50 unless set, never over 100), and nothing for an empty list (see `docs/adr/0042-a-body-design-takes-the-place-of-the-layouts-body-text-and-its-columns-split-the-section.md`).
_Avoid_: loop, for-each block, iterator (in the UI and docs)

**Locale chain**:
The locales tried for a recipient, most specific first and always ending at en-US, such as `fr-CA` → `fr` → `en-US`. A Slot takes its value from the first locale in the chain that has one (see `docs/adr/0004-locale-first-slot-resolution.md`).
_Avoid_: language fallback, translation fallback

**Language**:
What the editor calls a locale, by its name: "French", "French (Canada)". English (en-US) is the base every email has and every other language falls back to; an email gets another from "Add a language…" in its ⋯, and one with English alone shows no language at all (see `docs/adr/0119-languages-are-back-in-the-editor-on-an-english-base.md`). A common email's languages are its Account's: added, written and removed on its page in the Account area, and there on every Workspace's copy (see `docs/adr/0122-the-account-writes-a-common-emails-languages.md`). An Account's Saved sections are written in English only.
_Avoid_: locale, a code such as `fr-CA` (in the editor, outside developer details); translation (nothing is translated for anyone)

## Publishing

**Draft**:
An edit to a Theme field, Slot, Body design or Layout that recipients don't see until the next publish.
_Avoid_: pending change, unsaved

**Version**:
A numbered snapshot created by each publish and never changed afterwards.
_Avoid_: release, revision (a common Template's revision is the Account's publish of it, not a Version)

**Starting point**:
What counts as live in a Workspace before its first Version: the shell Layout, the Theme it started with (its Account's Brand, else Livery's default) and no Workspace fields. Drafts are compared with it, so a new Workspace has nothing waiting (see `docs/adr/0070-a-new-workspace-starts-with-nothing-waiting-and-an-email-publishes-alone.md`, `docs/adr/0074-an-emails-publish-takes-the-brand-and-details-it-shows-along.md`).
_Avoid_: Version 0, initial version

**Critical Template**:
A Template only people publish changes to, such as a password reset. Agents never publish a change to its email, including a Theme or Layout change that reaches it. A Manager flags it, signed in.
_Avoid_: protected template, locked template (a Locked Element is something else)

**Publish request**:
An Editor's or an agent's request that a Manager publish drafts: an agent's asks for the current drafts, an Editor's for one email's (a Selected publish, asked from the email). Approving it publishes those drafts, unless they changed since the request; rejecting it (the editor's Decline) can carry a reason for whoever asked, who is emailed it and sees it on the email until they change it or ask again.
_Avoid_: approval request, change request, pull request

**Notification**:
An email from Livery's own mail that tells a person something needs them: a Publish request waiting (to the Workspace's Managers), their change live or their request declined (to the Member who asked), an Account's update to a common Template their Workspace has its own version of (to its Managers), or 80% of the Monthly allowance used (to the Account's Owners). Each person turns each kind off for themselves under "You" → Notifications; all are on until then. At most one of a kind goes to a person in 10 minutes: the rest wait and arrive together in the next (see `docs/adr/0065-notifications-are-batched-per-person-and-kind-and-a-persons-rows-are-isolated-by-their-user-id.md`, `docs/adr/0083-a-declined-request-tells-whoever-asked-and-stands-until-the-drafts-change.md`).
_Avoid_: alert (an Alert is an SDK's report), notice (the Plan page's in-app notice)

**Selected publish**:
A Member's publish of the parts of the drafts they chose: some Templates' drafts, the Theme's, the Layout's with its Shared Slots. Publish on an email is a Selected publish of its Template, with the Brand's changes and the changes to the Workspace fields it shows when its review's "Also going live" box is ticked (and the Theme always while it was never published); no other email's drafts go along. It makes one Workspace-wide Version, and the drafts left out stay drafts. A **Selected rollback** ("Go back" on an email) republishes the chosen parts of an earlier Version the same way (see `docs/adr/0047-a-selected-publish-takes-the-chosen-parts-of-the-drafts-over-the-published-version.md`, `docs/adr/0053-each-email-publishes-on-its-own-and-goes-back-on-its-own.md`, `docs/adr/0074-an-emails-publish-takes-the-brand-and-details-it-shows-along.md`).
_Avoid_: partial publish, cherry-pick

**Bundle**:
What a Version delivers to the SDK: every Template's compiled email in each of its locales, with the Theme and the Workspace fields, ready to render without further calls to Livery.
_Avoid_: package, build, artifact

**Render server**:
The HTTP service that renders with the SDK for platforms that don't run Node (`POST /v1/render`), hosted by Livery or self-hosted beside the platform's own app, from the same Docker image (see `docs/render-api.md`).
_Avoid_: render proxy, rendering service

## Sending

**Sending method**:
How a Workspace's emails go out when an app calls `POST /v1/send`: **built-in** (Livery's own sending, the default), **provider** (a Provider connection) or **app** (the app sends and Livery only renders, so `POST /v1/send` answers `sending_off`). An Account sets it for its Workspaces and a Workspace may override it (see `docs/adr/0051-livery-sends-and-provider-secrets-are-encrypted-at-rest.md`).
_Avoid_: delivery mode, transport

**Provider connection**:
A customer's own email provider (SMTP, Resend, SendGrid, Mailgun or Amazon SES) that Livery sends through, the Account's or a Workspace's, which wins. Its secret is stored encrypted and never shown again, only its last 4 characters.
_Avoid_: integration, credentials, mail account

**Sending domain**:
A domain for built-in sending, an Account's or a Workspace's own: its Owner, Admin or Manager names the address emails should come from, adds the DNS records Livery shows, and once SES finds them (the domain is verified) built-in sending sends from that address instead of `<workspace slug>@<Livery's sending domain>`. Every Workspace of an Account sends from the Account's unless it verified one of its own, and the Account's lifts its daily cap. One Account or Workspace at a time may use a domain (see `docs/adr/0059-built-in-sending-sends-from-livery-until-a-domain-is-verified-and-pauses-on-bounces.md`, `docs/adr/0078-an-account-verifies-one-sending-domain-for-all-its-workspaces.md`).
_Avoid_: custom domain, sender identity, verified sender

**Daily cap**:
The most emails an Account's Workspaces may send through built-in sending in a UTC day: its Plan's (100 on Free), and 100 from Livery's own address until a Workspace's Sending domain is verified (`daily_cap_reached` and `unverified_domain_cap_reached`).
_Avoid_: rate limit, quota (the plan's monthly allowance is something else)

**Plan**:
What an Account may do: its Monthly allowance, its Daily cap, how many Workspaces it may have, and how many emails and Editors (in the plan's sense, below) it may have. Every Account starts on **Free** (3,000 a month, 100 a day, 1 Workspace, 5 emails, 1 editor); an operator defines plans with the plan script, and an Account moves to a **Paid plan** (Brand, Team or Platform) when its Owner pays for it by card on Stripe's checkout page, monthly or yearly, and back to Free when that payment ends; Stripe sells the plan on Livery's behalf (see `docs/adr/0123-owners-pay-for-a-plan-through-stripe-which-sells-on-liverys-behalf.md`). An operator can still put an Account on any plan by hand. A new Workspace past the plan's number answers `workspace_limit_reached` (see `docs/adr/0054-plans-set-an-accounts-monthly-allowance-daily-cap-and-workspaces-and-an-operator-sets-them.md`); a new email `template_limit_reached`, and a new editor `editor_limit_reached`. Only new ones are refused: what an Account has already stays and keeps working (see `docs/adr/0116-a-plan-limits-an-accounts-emails-and-editors-and-only-new-ones-are-refused.md`).
_Avoid_: tier, subscription, package

**Plan's emails and editors**:
What a Plan's `templates` and `editors` count, per Account. Its emails are each common email once and each Workspace's own emails; a Workspace's copy of a common email doesn't count. Its editors are everyone whose role can change an email (Owners, Admins, Managers and Editors), once each, and every invitation waiting to make someone one; Viewers don't count. Null in the plan is no limit.
_Avoid_: seats, users

**Monthly allowance**:
The built-in sends a Plan includes each UTC calendar month, counted across the Account's Workspaces. At 80% its Owners get an email (a Notification) and the Account area a notice; at 100% sends answer `quota_reached` and are logged as refused. Provider and App sending, test keys and test sends don't count.
_Avoid_: quota, credits, limit

**Paused**:
An Account whose built-in sending Livery stopped because over 5% of its emails bounced or over 0.1% were marked as spam in the last 7 days (`sending_paused`). Its Owners are emailed; an operator resumes it.
_Avoid_: suspended, blocked, banned

**Sent log**:
A Workspace's record of what `POST /v1/send` and Send in the editor did in the last 30 days: the email, the recipient, the time, and whether it was sent, failed or refused, and why. After 30 days the recipient and subject are cleared (see `docs/adr/0052-the-sent-log-keeps-recipients-for-30-days.md`).
_Avoid_: activity, history, outbox

**Test inbox**:
Where a test key's emails go instead of a real inbox: the Sent log's test rows, each with the email itself, for 30 days. The editor lists them under Sent › From test keys.
_Avoid_: sandbox, test outbox

## Access

**Member**:
A person who belongs to a Workspace with one Role. One person can be a Member of several Workspaces, with a different Role in each. An Account's Owners and Admins act as Managers in every Workspace of it without being Members.
_Avoid_: user (for the membership), seat, teammate

**Invitation**:
An emailed offer to join one Workspace with a Role, sent by its Managers (or the Account's Owners and Admins), which works for 48 hours. Its link carries a secret only the email holds: opening it names who invited whom to what, and one click joins, proving the address as an emailed sign-in link does and signing that browser in as the invitee. Someone new to Livery gives their name first and gets an empty Account of their own (see `docs/adr/0075-an-invitation-link-joins-in-one-step-and-owners-delete-the-account.md`).
_Avoid_: invite code, access request

**Sign-in provider**:
Google or GitHub, when a person signs in or up with "Continue with Google" or "Continue with GitHub" instead of an email. Each is on only where Livery has its OAuth app, and its sign-in joins an existing person only when both the provider and Livery have proven the email (see `docs/adr/0115-continue-with-google-or-github-joins-a-sign-in-only-when-both-proved-the-email.md`). Not a Provider connection, which sends email.
_Avoid_: social login, identity provider, IdP

**Role**:
What a Member may do in their Workspace: **Manager**, **Editor** or **Viewer**. Viewers read and send themselves tests; Editors also draft, send a published email to up to 50 people from the editor, manage (not make) their own developer keys and ask for a publish (a Publish request); Managers also publish, roll back, and make and manage every Workspace key, Members and the Workspace's settings (see `docs/adr/0023-every-member-manages-their-own-cli-keys.md`, `docs/adr/0048-accounts-own-workspaces-and-account-rows-are-isolated-by-the-account-id.md`).
_Avoid_: permission level, access level

**Account role**:
What a person may do in an Account: **Owner** or **Admin**. Both act as Managers in every Workspace of the Account, see its Workspaces and people, create Workspaces, make other Admins, and make Account keys and see and revoke every key in the Account; only Owners make Owners, see the Plan, pay for one and delete the Account (with every Workspace in it), and an Account always keeps one (see `docs/adr/0075-an-invitation-link-joins-in-one-step-and-owners-delete-the-account.md`).
_Avoid_: super admin, org admin

**Send key**:
An API key for an app's production code: it renders and sends, and reads published Bundles and posts alert events, nothing else. Before v3 it was the **SDK key** (`lv_sdk_…`), which still works as a Workspace live send key (see `docs/adr/0055-keys-have-a-kind-a-mode-and-a-scope.md`).
_Avoid_: public key, read key, production key

**Developer key**:
An API key for the CLI, the MCP server and scripts that belongs to one person and can do what their Role allows, no more: draft, push and ask for a publish. Before v3 it was the **CLI key** (`lv_cli_…`), which still works as a Workspace live developer key.
_Avoid_: personal access token, agent key

**Test key** and **live key**:
A key's mode. A test key never delivers to a real inbox; a live key does. Both read the same published Bundles.
_Avoid_: sandbox key, production key

**Account key** and **Workspace key**:
A key's scope. A Workspace key works in its Workspace; its Managers make those. An Account key works in every Workspace of its Account and names the one it means on each call (`workspace`, an ID or slug); its Owners and Admins make those.
_Avoid_: global key, master key

**Agent**:
Whatever calls Livery with a developer key or an Assistant's access token: the local MCP server, a script, a coding agent, a connected assistant. Agents draft and request a publish; they publish only when the Workspace setting allows it, and never a Critical Template. A signed-in Member is a person.
_Avoid_: bot, AI user

**Assistant**:
A hosted AI app that speaks MCP, such as Claude or ChatGPT, that a Member connects to one of their Workspaces through Livery's OAuth server (a **connected assistant**). It works as that Member, as an Agent: drafts and Publish requests, never a Critical Template. Each connection is a grant the Member can revoke (see `docs/adr/0033-a-connected-assistant-is-an-agent-bound-to-one-member-and-workspace.md`).
_Avoid_: OAuth client, app, integration, connector (in docs and UI)

**Audit log**:
The record of every write in a Workspace, each with the Member or key that made it. An Account has its own, of the writes to the Account itself (its keys, roles, sending, common Templates and brand) and the Workspaces made in it (see `docs/adr/0073-an-accounts-own-writes-go-in-the-accounts-audit-log.md`). The editor shows an Account's to its Owners and Admins as Account › Activity, each write in a sentence.
_Avoid_: activity feed, history (Version history is something else)
