import { expect, test } from "@playwright/test";
import { body, designer, openDesigner, properties, seedDesign } from "./designer-kit.ts";

/**
 * A divider with no space around it is a line one pixel tall, and a spacer can be a few pixels:
 * a person aiming at the line, or just beside it, picks it all the same.
 */
test("a one-pixel line and a two-pixel gap are picked with a click on them or just beside them", async ({
  page,
}) => {
  const person = await seedDesign(
    [
      { id: "el_above", type: "text" },
      { id: "el_line", type: "divider", style: { padding: "0", thickness: 1 } },
      { id: "el_middle", type: "text" },
      { id: "el_gap", type: "spacer", height: 2 },
      { id: "el_below", type: "text" },
    ],
    {
      "el_above.text": "<p>Above the line</p>",
      "el_middle.text": "<p>Between the line and the gap</p>",
      "el_below.text": "<p>Below the gap</p>",
    },
  );
  await openDesigner(page, person);
  for (const [id, name] of [
    ["el_line", "Divider"],
    ["el_gap", "Spacer"],
  ] as const) {
    const block = body(page).locator(`li[data-element="${id}"]`);
    await block.scrollIntoViewIfNeeded();
    const box = (await block.boundingBox())!;
    expect(box.height).toBeLessThan(4);
    // Two pixels under it, as a hand that's nearly on it clicks (away from the middle, where the
    // "+" between two blocks is).
    const x = box.x + box.width / 4;
    const y = box.y + box.height + 2;
    await page.mouse.move(x, y);
    await page.mouse.click(x, y);
    await expect(properties(page).getByText(name, { exact: true }).first()).toBeVisible();
    await expect(
      block.getByRole("button", { name: new RegExp(`^${name}`) }).first(),
    ).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
  }
  await expect(designer(page)).toBeVisible();
});

test("a divider with room around it leaves the small text right above it the text's to click", async ({
  page,
}) => {
  const person = await seedDesign(
    [
      { id: "el_small", type: "text", style: { fontSize: 11, lineHeight: 13, padding: "0" } },
      { id: "el_rule", type: "divider", style: { padding: "20px 30px" } },
    ],
    { "el_small.text": "<p>Small words just above a line</p>" },
  );
  await openDesigner(page, person);
  const text = body(page).locator('li[data-element="el_small"]');
  const box = (await text.boundingBox())!;
  // Low on the words, a pixel above their bottom edge.
  const x = box.x + box.width / 4;
  const y = box.y + box.height - 1;
  await page.mouse.move(x, y);
  await page.mouse.click(x, y);
  await expect(designer(page).locator('[role="textbox"][contenteditable="true"]')).toBeVisible();
  await expect(properties(page).getByText("Divider", { exact: true })).toHaveCount(0);
});
