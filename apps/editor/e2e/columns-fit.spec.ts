import { expect, test, type Locator } from "@playwright/test";
import {
  body,
  openDesigner,
  properties,
  saved,
  seedDesign,
  selectBlock,
  sentEmail,
  showView,
  template,
} from "./designer-kit.ts";
import { asPerson } from "./seed.ts";

/**
 * Columns fitted to their content (docs/adr/0108): an icon beside its words, centred in the
 * email on a computer and on a phone, on the canvas and in the sent email.
 */

const PIN = "https://pictures.livery.example/pin.png";
const elements = [
  {
    id: "el_contact",
    type: "columns",
    style: { verticalAlign: "middle" },
    children: [
      [{ id: "el_pin", type: "image", src: PIN, width: 24, style: { padding: "4px" } }],
      [{ id: "el_where", type: "text", style: { padding: "4px" } }],
    ],
  },
];
const texts = { "el_pin.alt": "Pin", "el_where.text": "<p>240 E Illinois St</p>" };

/** How far the middle of `inner` is from the middle of `outer`, in pixels. */
async function offCentre(inner: Locator, outer: Locator): Promise<number> {
  const a = (await inner.boundingBox())!;
  const b = (await outer.boundingBox())!;
  return Math.abs(a.x + a.width / 2 - (b.x + b.width / 2));
}

/** How far below its words' middle the pin's middle is, in `scope`, in pixels. */
async function level(scope: Locator): Promise<number> {
  const pin = (await scope.getByAltText("Pin").boundingBox())!;
  const words = (await scope.getByText("240 E Illinois St").boundingBox())!;
  return pin.y + pin.height / 2 - (words.y + words.height / 2);
}

test("a row fitted to its content is centred on a computer and on a phone, on the canvas and in the sent email", async ({
  page,
}) => {
  const person = await seedDesign(elements, texts);
  await openDesigner(page, person);
  await selectBlock(page, "2 columns");
  const widths = properties(page).getByLabel("Widths", { exact: true });
  await widths.selectOption("fit");
  await expect(widths).toHaveValue("fit");
  // Side by side on every screen already: nothing to keep.
  await expect(properties(page).getByLabel("Keep side by side on phones")).toHaveCount(0);
  await saved(page);
  await expect
    .poll(async () => {
      const response = await asPerson(
        person,
        person.workspaces.Harbour!,
        "GET",
        `/v1/templates/${template}/body-design`,
      );
      const { design } = (await response.json()) as { design: { elements: { fit?: boolean }[] } };
      return design.elements[0]?.fit;
    })
    .toBe(true);

  // The canvas: the pin and its words together, in the middle of the row.
  const row = body(page).getByTestId("columns-row");
  const pair = async () => {
    const first = (await row.getByRole("list", { name: /^Column 1 of/ }).boundingBox())!;
    const second = (await row.getByRole("list", { name: /^Column 2 of/ }).boundingBox())!;
    const box = (await row.boundingBox())!;
    // Side by side, middle to middle (vertical alignment Middle), and together in the middle.
    const middle = (one: typeof first) => one.y + one.height / 2;
    expect(Math.abs(middle(first) - middle(second))).toBeLessThanOrEqual(2);
    expect(second.x).toBeGreaterThanOrEqual(first.x + first.width - 1);
    return Math.abs((first.x + second.x + second.width) / 2 - (box.x + box.width / 2));
  };
  expect(await pair()).toBeLessThanOrEqual(6);
  await showView(page, "Mobile");
  expect(await pair()).toBeLessThanOrEqual(6);

  // The sent email: one centred table, the words beside the pin, at a computer's width.
  const email = await sentEmail(page, "240 E Illinois St");
  const table = email
    .locator('table[align="center"][style*="margin:0 auto"]')
    .filter({ has: email.getByAltText("Pin") });
  await expect(table).toHaveCount(1);
  expect(await offCentre(table, email.locator("body"))).toBeLessThanOrEqual(4);
  const pin = (await email.getByAltText("Pin").boundingBox())!;
  const words = (await email.getByText("240 E Illinois St").boundingBox())!;
  expect(Math.abs(pin.y + pin.height / 2 - (words.y + words.height / 2))).toBeLessThanOrEqual(6);
  expect(words.x).toBeGreaterThan(pin.x + pin.width - 1);
});

test("a small icon is level with its words on the canvas, as in the sent email: its block is as tall as the picture", async ({
  page,
}) => {
  // The icon is served here: the suite is offline.
  await page.context().route(PIN, (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"><rect width="36" height="36" fill="#445559"/></svg>',
    }),
  );
  const row = {
    type: "columns",
    widths: [23, 77],
    keepSideBySide: true,
    style: { padding: "0", verticalAlign: "middle" },
  };
  const person = await seedDesign(
    [
      {
        ...row,
        id: "el_contact",
        children: [
          [
            {
              id: "el_pin",
              type: "image",
              src: PIN,
              width: 18,
              style: { padding: "0", align: "right" },
            },
          ],
          [
            {
              id: "el_where",
              type: "text",
              style: { padding: "0", fontSize: 14, lineHeight: 22, paragraphSpacing: 0 },
            },
          ],
        ],
      },
    ],
    texts,
  );
  await openDesigner(page, person);

  // On the canvas: an 18 px picture takes 18 px, with no line's worth of space below it, so a
  // row's middle is the picture's middle.
  const canvas = body(page);
  await expect(canvas.getByAltText("Pin")).toBeVisible();
  const column = canvas.getByTestId("columns-row").getByRole("list", { name: /^Column 1 of/ });
  expect((await column.boundingBox())!.height).toBeCloseTo(18, 0);
  expect(Math.abs(await level(canvas))).toBeLessThanOrEqual(1);

  // In the sent email, the same.
  const email = await sentEmail(page, "240 E Illinois St");
  expect(Math.abs(await level(email.locator("body")))).toBeLessThanOrEqual(1);
});

test("a small logo's block is as tall as its picture on the canvas, as in the sent email", async ({
  page,
}) => {
  await page.context().route(PIN, (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"><rect width="36" height="36" fill="#445559"/></svg>',
    }),
  );
  const person = await seedDesign(
    [
      {
        id: "el_brand",
        type: "columns",
        widths: [23, 77],
        keepSideBySide: true,
        style: { padding: "0", verticalAlign: "middle" },
        children: [
          [
            {
              id: "el_mark",
              type: "logo",
              src: PIN,
              alt: "Pin",
              width: 18,
              style: { padding: "0" },
            },
          ],
          [{ id: "el_where", type: "text", style: { padding: "0", lineHeight: 22 } }],
        ],
      },
    ],
    { "el_where.text": "<p>240 E Illinois St</p>" },
  );
  await openDesigner(page, person);
  const canvas = body(page);
  await expect(canvas.getByAltText("Pin")).toBeVisible();
  const column = canvas.getByTestId("columns-row").getByRole("list", { name: /^Column 1 of/ });
  expect((await column.boundingBox())!.height).toBeCloseTo(18, 0);
});
