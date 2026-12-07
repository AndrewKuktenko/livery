# A plan limits an Account's emails and editors, and only new ones are refused

Launch pricing has a paid single-brand tier (Brand: 1 Workspace, unlimited emails, 5 editors) beside Free (1 Workspace). Until now a plan (ADR 0054) limited only built-in sends and Workspaces, so Brand sold nothing Free didn't. Free now has at most **5 emails** and **1 editor**, and a plan row says how many of each its Accounts may have.

## The plan's two numbers

`plans` gains `templates` and `editors`, each nullable: null is no limit. The migration sets Free to 5 and 1 and leaves every other plan already defined (staging's, a pilot's) with no limit. The plan script takes them as `define <plan> ... [--templates <count>] [--editors <count>]`; a flag left out is no limit, and defining a plan again without one takes its limit away. The dev API's and the tests' `development` plan has no limit on either. `GET /v1/accounts/{accountId}/plan` answers both numbers in `plan`, and the Account's counts as `templates` and `editors`; the Plan page shows them as "3 of 5", with what counts in an ⓘ.

## What counts as an email

Per **Account**, like built-in sends: each **common email** once (its `common_templates` row, published or not) and each **Workspace's own emails** (`templates` rows with no `common_template_id`), pushed from code or made in the editor, from a Starter, blank, by an agent's `create_email` or by the reference app. A **Workspace's copy of a common email doesn't count**: the common email does, so a common email going to 25 Workspaces takes one place, not 25. Deleted emails are gone (ADR 0064), so they don't count; deleting one makes room. A copy whose common email was deleted becomes the Workspace's own and counts from then on.

Per Account rather than per Workspace because that's what makes the tiers read the same way: Free and Brand have one Workspace, where it's the same thing, and on Team and Platform a per-Workspace number would multiply with every Workspace bought and give common emails a cost in each Workspace they reach. Counting the common email once rewards sharing an email instead of copying it.

## What counts as an editor

Everyone in the Account **whose role can edit an email**, once however many Workspaces they're in, by email address: its **Owners and Admins**, every Workspace's **Managers and Editors**, and every **pending, unexpired invitation** that would make someone one (a Manager's or Editor's, or an Account admin's). **Viewers don't count**: on Free an Owner can still share their Workspace with people who read and test. Invitations count because otherwise the cap is passed by inviting five people at once; a cancelled or expired one gives its place back.

## Only making one more is refused

- **An email:** `PUT /v1/templates/{key}` for a key the Workspace doesn't have, and `POST /v1/accounts/{accountId}/common-templates`, answer **409 `template_limit_reached`**: "This account's plan includes 5 emails, and it has 5. Livery can move it to a plan with more." The check (`checkTemplateRoom` in plans.ts) runs in the transaction that inserts, under an advisory lock per Account, as the Workspace limit does; it counts the other Workspaces' rows by entering each in turn (`enterWorkspace`). The CLI, the MCP tools and the reference app all create through that route, so they get the same refusal. A common email's publish and a new Workspace's copies (`writeCopy`) never check: a common email that exists always reaches its Workspaces.
- **An editor:** inviting someone as a Manager, an Editor or an Account admin (`POST /v1/invitations`, or `invite` on `POST /v1/workspaces`, checked before the Workspace is made), sending an expired one again, changing a member's role to one that edits (`PATCH /v1/members/{memberId}`), and giving someone an Account role (`PATCH /v1/accounts/{accountId}/people/{userId}`) answer **409 `editor_limit_reached`**: "This account's plan includes 1 editor, and it has 1. Owners, admins, managers and editors count, and invitations to be one; viewers don't. Livery can move it to a plan with more." Someone who already counts passes: a Manager made an Editor, an invited editor's invitation sent again, an Editor made an Admin. Accepting or joining an invitation never checks: it was counted when it was sent. The check (`checkEditorRoom`) reads the Account's people and invitations through the auth adapter, which owns those tables, so it takes no lock: two invitations sent at the same moment can both take the last place. It's a commercial limit, not a safety one, and the next invitation is refused.

**Nothing over a limit is blocked or removed.** An Account moved to a smaller plan, or over one from before this change, keeps its emails and people; they edit, publish, send and are sent to as before. Only one more email or editor is refused. The editor shows each refusal's message where the action was (New email, Common emails, Invite someone, a role's menu).

## Considered options

- **Per-Workspace emails:** simpler to count (one transaction), but each copy of a common email would take a place in every Workspace, and either the fan-out would be refused (an email that exists not reaching a Workspace) or it would push Workspaces past their limit silently.
- **Not counting invitations:** the cap could be passed by inviting everyone before anyone joins.
- **Counting Viewers:** Free would have no way to show an email to a colleague, and Viewers can't change anything Brand sells.
- **Limiting editors on Team and Platform too:** pricing gives them unlimited editors; nothing found needs a cap there. An operator can still define one with `--editors`.
- **Refusing edits and publishes past a limit:** a downgrade would stop a business's emails from being fixed, which costs it more than it saves Livery.

## Consequences

- Free's sign-up now limits what a new person tries: the first 5 emails and inviting a teammate as an editor. Viewers stay free.
- Plans for Brand, Team and Platform are defined with the script once billing exists (docs/runbook.md, "Change an Account's plan").
- Counting emails enters each Workspace of an Account, so it costs a query per Workspace. The check counts only on a plan with a limit (today, Free's one Workspace); the Plan page counts on every plan.
