import { expect, test, type Page } from "@playwright/test";
import { seedPerson, signIn } from "./seed.ts";
import { mouseClick } from "./ui.ts";

/**
 * Dark mode (src/colour-mode.ts): the dashboard opens light, the You menu switches it to the dark
 * look, and this browser keeps the choice: after a reload, and on the sign-in page.
 */

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

test.use({ viewport: { width: 1280, height: 800 } });

/** The page's own background colour, as drawn. */
function pageColour(page: Page): Promise<string> {
  return page.evaluate(() => getComputedStyle(document.body).backgroundColor);
}

test("the dashboard opens light; Dark mode on in the You menu makes it dark, and it's kept", async ({
  page,
}) => {
  const person = await seedPerson({ Stayline: booking });
  await signIn(page, person);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-mode", "light");
  expect(await pageColour(page)).toBe("rgb(251, 249, 244)");

  await mouseClick(page, nav.getByRole("button", { name: /^You\b/ }));
  const dark = page.getByRole("menuitemcheckbox", { name: /^Dark mode/ });
  await expect(dark).toHaveAttribute("aria-checked", "false");
  await mouseClick(page, dark);
  await expect(dark).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("html")).not.toHaveAttribute("data-mode");
  expect(await pageColour(page)).toBe("rgb(16, 24, 27)");

  // Kept in this browser: dark again after a reload, from the first paint.
  await page.reload();
  await expect(page.locator("html")).not.toHaveAttribute("data-mode");
  await expect(nav).toBeVisible();
  expect(await pageColour(page)).toBe("rgb(16, 24, 27)");

  // And on the sign-in page, before anyone is signed in.
  const signedOut = await page
    .context()
    .browser()!
    .newContext({
      storageState: {
        cookies: [],
        origins: await page
          .context()
          .storageState()
          .then((s) => s.origins),
      },
    });
  const signInPage = await signedOut.newPage();
  await signInPage.goto("/sign-in");
  await expect(signInPage.locator("html")).not.toHaveAttribute("data-mode");
  expect(await pageColour(signInPage)).toBe("rgb(16, 24, 27)");
  await signedOut.close();

  // Back off.
  await mouseClick(page, nav.getByRole("button", { name: /^You\b/ }));
  await mouseClick(page, page.getByRole("menuitemcheckbox", { name: /^Dark mode/ }));
  await expect(page.locator("html")).toHaveAttribute("data-mode", "light");
  expect(await pageColour(page)).toBe("rgb(251, 249, 244)");
});
