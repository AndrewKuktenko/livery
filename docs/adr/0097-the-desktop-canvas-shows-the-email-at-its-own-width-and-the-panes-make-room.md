# The Desktop canvas shows the email at its own width, and the panes make room

Amends ADR 0093's first consequence. At a window 1280 px wide the designer gave the canvas about 470 px whatever the Brand's email width (ADR 0088), so a 600, 700 or 800 px email was laid out narrower than it's sent: its paragraphs broke into different lines and a full-width button's label was cut off. A manager arranged an email that wasn't the one sent.

**On Desktop the card is always as wide as the email is sent**, and the panes around it make room for it, in this order, as the window and the page around the designer leave it (measured, not by the window's width alone):

1. The Blocks down the canvas's left and Properties down its right, as before, where all three fit.
2. Else the Blocks across the top of the canvas, on one or two lines (Sections and Advanced after the blocks), and Properties beside the canvas.
3. Else Properties lie over the canvas's right edge as a panel while something is selected, with a ✕ to close it; closed, a "Properties" button in its place brings it back, and the email's background and card are reached from the entry above the canvas, as on a phone. The card sits at the canvas's left, so the panel covers as little of it as there is.
4. A designer narrower than the email alone keeps the email's width and scrolls sideways inside the canvas, never the page.

At 1280 px a 600 px email takes the second arrangement; 700 and 800 px the third. From about 1440 px a 600 px email has the first; at 1728 px a 700 px one does.

The Mobile view and a phone's window are as before: the email at a phone's width, Properties as a sheet on a phone.

A button's label on the canvas wraps as the sent email's does, rather than being kept on one line and cut at the column's edge.

## Considered options

- **Scale the email down** ("Shown at 78%"). Everything stays on screen, but every pointer position on the canvas would have to be mapped: the caret placed by a click, a drag's drop point, dnd-kit's measurements, the text toolbar, block outlines and handles. Text would also render at sizes the email never uses, and a manager reads 12 px type at 9 px. Not chosen while editing can be kept exact without it.
- **Let the canvas scroll sideways at every width.** Simple, but at 1280 px a 700 px email would always hide part of itself, for panes that could have moved.
- **Collapse the app's main navigation on the email page.** Gives 240 px back at 1280, but changes the whole app's shell for one page.

## Consequences

- With Properties over the canvas, part of a wide email's right side is under the panel while a block is selected; the ✕ shows it all.
- The arrangement depends on the Brand's email width: changing Email width can move the panes.
- `data-arrangement` on the designer's panes (`side`, `top`, `over`, `phone`) says which one is in use.
