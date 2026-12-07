import { expect, test, type Locator } from "@playwright/test";
import {
  body,
  designer,
  openDesigner,
  seedDesign,
  sentEmail,
  shot,
  showView,
} from "./designer-kit.ts";
import { asPerson } from "./seed.ts";

/**
 * A field's chip on the canvas takes its colour from its text: light text on a dark background
 * makes a light chip, dark text on the card a dark one, so either reads. "Highlight fields" off
 * shows each field in the email's own colours, as it's sent, and stays off on the next visit.
 */

const design = [
  { id: "el_dark", type: "text", style: { color: "#ffffff", backgroundColor: "#111111" } },
  { id: "el_light", type: "text", style: { color: "#1f2937" } },
];
const words = {
  "el_dark.text": "<p>Over the photo {{ firstName }}</p>",
  "el_light.text": "<p>On the card {{ firstName }}</p>",
};

/** The relative luminance of a computed `rgb()`/`color(srgb …)` colour, 0 (black) to 1. */
function luminance(css: string): number {
  const parts = css.match(/[\d.]+/g)!.map(Number);
  const scale = css.startsWith("color(") ? 1 : 255;
  const [r, g, b] = parts.slice(0, 3).map((part) => {
    const c = part / scale;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

async function chipColour(chip: Locator): Promise<number> {
  return luminance(await chip.evaluate((element) => getComputedStyle(element).color));
}

test("a field reads on a dark background as on a light one, and Highlight fields off shows the email's own colours", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person);
  const onDark = body(page).getByText("Over the photo").locator(".liquid-chip");
  const onLight = body(page).getByText("On the card").locator(".liquid-chip");
  await expect(onDark).toHaveText("Ada");
  await expect(onLight).toHaveText("Ada");

  // Highlighted, the chip on #111 is light and the one on the card dark: each clears 4.5:1.
  expect(contrast(await chipColour(onDark), luminance("rgb(17, 17, 17)"))).toBeGreaterThan(4.5);
  expect(contrast(await chipColour(onLight), 1)).toBeGreaterThan(4.5);
  await shot(page, "fields-highlighted");

  // Off: each field in its text's own colour, untinted.
  const highlight = designer(page).getByRole("checkbox", { name: "Highlight fields" });
  await expect(highlight).toBeChecked();
  await highlight.uncheck();
  await expect(onDark).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(onDark).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(onDark).toHaveCSS("padding-left", "0px");
  await expect(onLight).toHaveCSS("color", "rgb(31, 41, 55)");
  await shot(page, "fields-plain");

  // Kept in this browser: the next visit opens with fields as they're sent.
  await page.reload();
  await expect(onDark).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(
    designer(page).getByRole("checkbox", { name: "Highlight fields" }),
  ).not.toBeChecked();
});

test("a field with a long value shows all of it on the canvas, wrapping in its column as the sent email does", async ({
  page,
}) => {
  const ADDRESS =
    "Building 4, Suite 1200, 240 East Illinois Street, Streeterville, Chicago, Illinois 60611, United States";
  const person = await seedDesign(
    [
      {
        id: "el_row",
        type: "columns",
        widths: [23, 77],
        keepSideBySide: true,
        children: [
          [{ id: "el_left", type: "text" }],
          [{ id: "el_where", type: "text", style: { padding: "0", lineHeight: 22 } }],
        ],
      },
    ],
    { "el_left.text": "<p>Where</p>", "el_where.text": "<p>{{ workspace.address }}</p>" },
  );
  await asPerson(person, person.workspaces.Harbour!, "PATCH", "/v1/details", {
    values: { address: ADDRESS },
  });
  await openDesigner(page, person);

  // The whole address, never cut short: the canvas reads as the email will.
  const chip = body(page).locator(".liquid-chip").filter({ hasText: "Building 4" });
  await expect(chip).toHaveText(ADDRESS);
  // Too long for one line of its column: it wraps inside the column, as words do.
  const column = body(page)
    .getByTestId("columns-row")
    .getByRole("list", { name: /^Column 2 of/ });
  const paragraph = chip.locator("xpath=ancestor::p[1]");
  const lines = async () => {
    const inColumn = (await column.boundingBox())!;
    const value = (await chip.boundingBox())!;
    expect(value.x + value.width).toBeLessThanOrEqual(inColumn.x + inColumn.width + 1);
    return Math.round((await paragraph.boundingBox())!.height / 22);
  };
  expect(await lines()).toBeGreaterThan(1);

  // On a phone, as many lines as the sent email gives it there (the Inbox view is a phone's).
  await showView(page, "Mobile");
  const onPhone = await lines();
  const email = await sentEmail(page, "Building 4");
  const sent = email.locator("p").filter({ hasText: "Building 4" });
  expect(Math.round((await sent.boundingBox())!.height / 22)).toBe(onPhone);
});
