import { expect, test, type Page } from "@playwright/test";
import { seedDesign, template } from "./designer-kit.ts";
import { asPerson } from "./seed.ts";

/**
 * A picture with no width of its own fills its column in the sent email, at every window width:
 * never wider than the column (on a phone, in Columns kept side by side, it used to hang over
 * the next column), and exactly as wide at the email's full width (33% of 640 px is 211.2 px: a
 * 211 px picture leaves a line of the row's colour beside it).
 */

const PHOTO = "https://pictures.livery.example/wide.png";
const picture = (id: string) => ({ id, type: "image", src: PHOTO, style: { padding: "0" } });
const row = (id: string, props: object = {}) => ({
  id,
  type: "columns",
  widths: [33, 34, 33],
  children: [[picture(`${id}a`)], [picture(`${id}b`)], [picture(`${id}c`)]],
  style: { row: { backgroundColor: "#112233" } },
  ...props,
});

const elements = [
  { id: "el_top", type: "text" },
  row("el_stack"),
  row("el_keep", { keepSideBySide: true }),
  // Two columns, so each is wider than a phone's window when the email is at its full width.
  {
    ...row("el_pair", { keepSideBySide: true, widths: [50, 50] }),
    children: [[picture("el_paira")], [picture("el_pairb")]],
  },
  {
    id: "el_box",
    type: "section",
    style: { padding: "12px 16px", backgroundColor: "#e8dcc8" },
    children: [row("el_boxed", { keepSideBySide: true }), row("el_boxstack")],
  },
];
/** The pictures, in the email's order. */
const PICTURES = [
  ...["el_stack", "el_keep"].flatMap((id) => [`${id}a`, `${id}b`, `${id}c`]),
  "el_paira",
  "el_pairb",
  ...["el_boxed", "el_boxstack"].flatMap((id) => [`${id}a`, `${id}b`, `${id}c`]),
];
const words = {
  "el_top.text": "<p>Pictures in rows.</p>",
  ...Object.fromEntries(PICTURES.map((id) => [`${id}.alt`, "A grey picture"])),
};

interface Measured {
  /** The picture's left and right edges and its column's, in pixels. */
  picture: { left: number; right: number };
  column: { left: number; right: number };
}

/** Each picture of the sent email (the drafts compiled) in a window `width` wide, by its column. */
async function measuredAt(page: Page, html: string, width: number): Promise<Measured[]> {
  await page.setViewportSize({ width, height: 1600 });
  await page.setContent(html);
  await expect(page.locator(`img[src="${PHOTO}"]`)).toHaveCount(PICTURES.length);
  await expect(page.locator(`img[src="${PHOTO}"]`).last()).toBeVisible();
  return page.locator(`img[src="${PHOTO}"]`).evaluateAll((images) =>
    images.map((image) => {
      const column = image.closest('div[class*="mj-column-per"]')!;
      const [inner, outer] = [image.getBoundingClientRect(), column.getBoundingClientRect()];
      return {
        picture: { left: inner.left, right: inner.right },
        column: { left: outer.left, right: outer.right },
      };
    }),
  );
}

test("a picture filling a column is never wider than the column, on a phone or a desktop, stacked or kept side by side", async ({
  page,
}) => {
  // The pictures are served here: the suite is offline.
  await page.context().route(PHOTO, (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="300"><rect width="1200" height="300" fill="#94a3b8"/></svg>',
    }),
  );
  const person = await seedDesign(elements, words, { emailWidth: "640" });
  const response = await asPerson(person, person.workspaces.Harbour!, "POST", "/v1/preview", {
    template,
  });
  const { html } = (await response.json()) as { html: string };

  // A phone; a window where stacking columns are side by side but narrower than at full width;
  // and the email at its full width.
  const off: string[] = [];
  for (const width of [320, 375, 479, 480, 560, 700, 1000]) {
    const measured = await measuredAt(page, html, width);
    for (const [index, { picture: inner, column }] of measured.entries()) {
      // Exactly its column, to a hundredth of a pixel: no wider, and no line beside it.
      if (
        Math.abs(inner.left - column.left) >= 0.01 ||
        Math.abs(inner.right - column.right) >= 0.01
      ) {
        off.push(
          `${PICTURES[index]!} at ${String(width)}px: ${String(inner.left)} to ${String(inner.right)} in a column ${String(column.left)} to ${String(column.right)}`,
        );
      }
    }
  }
  expect(off).toEqual([]);
});
