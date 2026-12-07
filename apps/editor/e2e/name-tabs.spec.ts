import { expect, test } from "@playwright/test";
import { body, openDesigner, properties, seedDesign } from "./designer-kit.ts";

/**
 * A Box's or Columns' name is a tab over its top edge, shown while the pointer is in the block
 * (docs/adr/0093). A hand heading for it from the middle of the block goes straight there, often
 * across the block above: the tab waits a moment for it rather than vanishing under the pointer.
 */
/** A column holding one text. */
const words = (id: string) => [{ id, type: "text" }];

test("a Columns' name tab stays for a hand that reaches it across the block above", async ({
  page,
}) => {
  const person = await seedDesign(
    [
      { id: "el_upper", type: "columns", children: [words("el_a"), words("el_b")] },
      { id: "el_lower", type: "columns", children: [words("el_c"), words("el_d")] },
    ],
    {
      "el_a.text": "<p>Upper left words, long enough to fill a line or two of the column.</p>",
      "el_b.text": "<p>Upper right words, long enough to fill a line or two of the column.</p>",
      "el_c.text": "<p>Lower left words, long enough to fill a line or two of the column.</p>",
      "el_d.text": "<p>Lower right words, long enough to fill a line or two of the column.</p>",
    },
  );
  await openDesigner(page, person);
  const lower = body(page).locator('li[data-element="el_lower"]');
  await lower.evaluate((node) => node.scrollIntoView({ block: "center" }));
  const box = (await lower.boundingBox())!;
  // In the lower row's right column, then on a straight line to its tab at the top left: the
  // line runs over the upper row for its last stretch.
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.6);
  const tab = lower.getByRole("button", { name: /^2 columns/ }).first();
  await expect(tab).toBeVisible();
  const to = (await tab.boundingBox())!;
  await page.mouse.move(to.x + 12, to.y + to.height / 2, { steps: 12 });
  await page.mouse.down();
  await page.mouse.up();
  await expect(tab).toHaveAttribute("aria-pressed", "true");
  await expect(properties(page).getByRole("heading", { name: /^2 columns/ })).toBeVisible();
});
