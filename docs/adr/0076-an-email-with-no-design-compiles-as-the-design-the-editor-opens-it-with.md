# An email with no design compiles as the design the editor opens it with

Amends ADR 0049. The v3 final spec review (b1) found that an email pushed from code, with a body and no design, opened in the designer with the Brand's logo, its body and a footer, but nothing was stored until the first edit. A publish before that edit sent only the body in the shell Layout, so recipients got no logo and no footer, and nothing on the page said so. ADR 0049 had accepted this ("until someone opens it in the designer and publishes the design it starts from"); managers whose developers `livery push` their emails meet it on their first publish.

**One starting design, in the contract.** `startingDesign` (`packages/contract/src/starting-design.ts`) makes the design from a Template's own body text by locale, the Layout and the Brand's values: a `logo` Element (unless the Layout draws `theme.logoUrl`), the body as one text Element (or one `html` Element when it has more than paragraphs, or Liquid tags, in any locale), and a small centred footer text Element with the Brand's footer, else "<sender name> · Questions? Just reply to this email." (unless the Layout draws `theme.footer`). The editor's check for "only paragraphs" moves with it, from the browser's DOM parser to the tag names, so both sides decide the same way.

**Compile uses it.** `compileBundle` gives each Template without a design its starting design before anything else compiles (`withStartingDesigns`, `packages/compile/src/starting.ts`), with fixed Element IDs (`el_startlogo`, `el_startbody`, `el_startfooter`) and their text as Element Slots beside the Template's own. So a publish, a preview, a test send and the checks all see the email the designer shows. Nothing is stored: the editor still stores the design (with new IDs) at the first edit, and undoing back to the start removes it again (ADR 0049), which now changes nothing recipients get.

**Only where it adds something and fits.** A Layout that draws both the logo and the footer itself (the reference app's), or that doesn't hold `{{ slot.body }}` alone in an `<mj-text>` (where a design goes, ADR 0042), compiles a Template without a design from its body Slot as before. So does a body with HTML an `html` Element refuses (`htmlProblems`: a script, an iframe), which keeps compiling, and being checked, as it always did.

**The checks read the body Slot.** The starting design's Element Slots repeat the body Slot (or the Brand's footer), so `checkSlotUse` skips them: a variable the schema doesn't declare stays one warning on the body Slot, as for any pushed email, not a second error on a Slot the developer never wrote.

## Considered options

- **Store the starting design when the email first opens.** One write, no compile change, but opening an email would make a change nobody made, notify and log it, and an email published from code would show a change waiting.
- **Store it when the editor publishes.** Fixes the editor's publish only: `livery publish`, the MCP tools and a request's approval would still send the body alone while the editor shows more.
- **Show only the body in the editor until someone adds a logo and footer.** Honest, but every pushed email would open without the Brand, against spec #50 ("A Template without a design opens with a design converted from its Text body").

## Consequences

- A pushed email on the default shell Layout now goes out with the Brand's logo (nothing when the Brand has none) and the footer, through the SDK too. Its plain text ends with the footer. Every locale gets the footer in the default locale's words until someone writes their own.
- The default Layout's golden files show the footer; the README's render example says its text "starts" with the body.
- A Brand footer with Liquid or HTML in it runs as an Element Slot's text, checked like any Slot.
