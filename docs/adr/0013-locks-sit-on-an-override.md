# A Lock sits on a level's own override, and the highest Locked level wins

A Lock is three nullable columns (`locked_at`, `locked_by_*`) on a `theme_overrides` or `slot_overrides` row, not a separate table. So a Lock sits on a Theme field's override, or on one locale's override of a Slot, and the Locked level always has its own value: `PUT /v1/theme/{field}/lock?group=…` (and `/v1/templates/{key}/slots/{slot}/{locale}/lock`) returns 409 `no_override` when that level has nothing set. To Lock an inherited value, an operator sets it at that level first. `DELETE` on the same path removes the Lock and keeps the value (for a Slot, whichever of that level's locales it sits on). Both need the `manageLocks` permission (Admins and Owners, ADR 0011).

Resolution stays a pure function in **compile**. For a Theme field (`resolveFields`) the most general Locked level wins; with no Lock, the nearest override wins as before. **A Slot Lock covers that Slot in every locale for all levels below it** (`resolveSlotsWithLevel`): every level below the most general Locking level is ignored for that Slot, and locale-first resolution (ADR 0004) runs over the Locking level and the levels above it. The Locking level may still hold the Slot in any locale, and so may the levels above it.

We first made Slot Locks per locale, as the storage suggests. That let an Editor get round a Lock on legal copy: under a Workspace Lock on the en-US footer, a Tenant `en` value reached every `en-GB` and `en-AU` recipient (their chain is `en-GB → en → en-US`), and a Tenant `fr` or `de` value reached everyone in those languages. Locking every locale one by one can't keep up with locales nobody has written yet, so a Lock now means "levels below can't touch this Slot". A Workspace that wants French legal copy writes its own `fr` value.

Overrides below a Lock are never deleted. Writing one, in any locale of a Locked Slot, is refused with 409 `locked` naming the Lock's level, and so is Locking below a Lock. Overrides that already existed, or that were written before a Lock above them was set, stay in the drafts unused; removing the Lock lets them apply again at the next publish. Clearing a Locked override is refused too (409 `locked`), because it would drop the Lock with it and let an Editor do what only Admins may. The resolved read routes (`GET /v1/theme`, `GET /v1/templates/{key}/slots`) return the winning Lock (`level`, `lockedBy`, `lockedAt`) with each value it decided.

(Superseded by ADR 0069: Locks went with the levels they held back. Locked Elements of common Templates (ADR 0067) are what an Account keeps fixed now.)

## Considered options

- A Lock that can sit on a level with no value and freezes whatever that level inherits: no extra step for operators, but every resolver, `slotLocales` and the "every Slot has en-US" check would have to handle Locks without values, and a Workspace edit would silently change what a Group "Locked".
- Snapshotting the inherited value into an override when Locking: one call instead of two, but the API would write a value nobody typed.
- Deleting lower overrides when a Lock is set: simpler resolution, but the Lock couldn't be undone without losing Tenants' work.
