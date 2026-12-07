# The canvas lays the email out as it's sent, and the page and card are selected on it

Amends ADR 0090's last paragraph on the canvas. The canvas gave every block a column for its drag handle on the left, at every depth, with nothing to match on the right; a Box and Columns kept a line for their name above them, a column list a dashed border and 4 px of padding, a Box without padding 4 px of it, and every list 12 px at its end. So an email's content sat right of centre on the canvas (a hero Box 78 px from the card's left edge and 36 px from its right), further right the deeper it was, and the sent email didn't match what a manager had arranged. The 12 px at the email's end also had round corners on the page's colour, which after a Box outside the card showed as two slivers of the card.

**The canvas lays blocks out exactly as the compiled email does.** The card's padding, a Box's margin and padding (none when it sets none), a column's padding, a row's stripe and each block's own padding are the only insets, the same left and right, at every depth. Columns stack on the Mobile view's phone as the email's do on one. A card whose Layout sets no padding has MJML's own (20 px above and below).

**What the designer adds lies over the email and takes no room in it:**

- A drag handle is on the page beside the card for the email's own blocks (the page keeps 28 px beside the card for it; on Mobile, outside the phone), at the block's left edge for a block inside another, and beside the name of a block that shows one. A click on it selects its block.
- A Box's and Columns' name is a tab over its top edge, with a Box's "Add here" beside it, shown while the pointer is anywhere in the block, or the block is selected or holds the selection. A Box whose first block is Columns stands its tab a line higher, over the Columns' own. Hidden, a tab takes no clicks, so it never covers the block above it unseen.
- A column's "Add here" sits astride its bottom edge; a list's end takes no room until something is dragged, when it opens 20 px to drop into (as much as it grew by before).
- What's selected is outlined inside its own box (an inset outline, no border), so the outline is the block's box and nothing moves when it's selected.

A conditional's and a repeat's name stays a line above what they hold: it is their only mark, nothing of theirs is in the sent email to lay it over, and it changes no left or right inset.

**The email's background and card are selected on the canvas**, as one thing named "Email background and card": by a click on the page around the card or on the card's own edge (its padding), and from an entry by that name in Properties while nothing is selected (above the email on a phone). Its Properties are the Brand's own fields for them (background colour, card colour, email width, card corners, border, padding, the space above and below), the Brand page's controls saving the Brand's drafts, under a note that they are part of the Brand and show in every email. They go live as every Brand change made from an email does: with that email's publish (ADR 0074) or the Brand's. Where the Brand isn't this person's to change there (a Viewer, a common email in the Account area, the embedded editor), the same entry shows the values with who can change them. The designer takes this from its caller (`brandFrame`): it still knows nothing of the API.

## Considered options

- **A matching gutter on the right.** Centred, but the canvas would still be narrower than the email at every depth, so columns and pictures would differ from what's sent.
- **Handles inside the card for top-level blocks too.** No room needed beside the card, but a handle would lie over a picture that runs to the card's edge.
- **A link to Brand in place of the fields.** One place to change the Brand, but the manager who asked where to change the background was in the designer, looking at it.
- **Background and card as each email's own.** That is another product: the card is the Brand's (ADR 0081, ADR 0088, ADR 0090).

## Consequences

- At a window 1280 px wide the canvas has about 470 px for the card, so a 600 px email is drawn narrower than it's sent, as before; its insets in pixels are still the email's.
- A click on the card's padding no longer clears the selection: it selects the background and card. Escape clears that.
- A Box with no padding has no space of its own to click: it's picked by its tab.
