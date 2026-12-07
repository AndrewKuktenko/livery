# Columns fitted to their content

A contact row is an icon beside its words (a pin and an address, a phone and a number), centred in the email. Columns could only split a row by fixed percents (ADR 0042): percents that centre the pair at 600 px leave it off-centre on a 375 px phone, and no width suits every address. An assistant rebuilding Elevated Living's Mila emails could only offer an HTML block (code in the editor, against building every email by hand) or stacking the icon above its words on phones.

**A columns Element can fit its columns to their content (`fit: true`).** Each column is then as wide as what's in it, the columns sit together in the middle of the row, side by side on every screen, and where the row is too narrow, words wrap inside their own column, still beside the icon. `widths` don't apply, so the contract refuses both together; `keepSideBySide` is implied. In the editor it's the last choice of a row's Widths, "Fit to content, centred", and "Keep side by side on phones" is hidden while it's chosen. Changing the number of columns keeps it.

**In the email it's one centred table, a cell per column.** MJML can only give a column a share of its row: `inline-block` boxes at percents, a media query setting them above phone width, and a table of its own with those widths in pixels for Outlook on Windows. The columns are written as an `<mj-group>` with the class `livery-fit`, and after MJML, `fittedColumns` (packages/compile/src/design.ts) replaces the group's content with `<table align="center" style="margin:0 auto">` and a cell per column holding what MJML wrote inside it, with the column's vertical alignment and colour. A table's cells are as wide as their content and wrap words before they overflow, which every mail app does, Outlook on Windows included, so the group's own Outlook table, the columns' share classes and their percent widths go. A picture in a fitted column keeps its own width rather than filling the column (`filledImages` doesn't mark it). The designer's canvas draws the row as a grid of `auto` tracks centred in the row.

## Considered options

- **An HTML block with the original's table.** Exact everywhere, but a manager sees code, not blocks.
- **Stack on phones.** Centred, but the phone layout differs from the original.
- **Override MJML's widths with `width:auto !important` in a `<style>`.** Shrinks the boxes where mail apps read `<style>`, but an `inline-block` box as wide as a long address drops under its icon instead of wrapping beside it, and Outlook on Windows keeps the percents.

## Consequences

- Any email can centre a row of icons and words with ordinary blocks, editable in the designer, and the MCP's `set_design` describes `fit`.
- A fitted row's columns have no width of their own: a picture in one needs its own width, and an empty column is as narrow as its padding.
- The table is Livery's HTML, not MJML's: a change to MJML's group output could need `fittedColumns` changed (the design-rows tests read the result).
