import { expect, test } from "@playwright/test";
import { asPerson, openEmailPublish, seedPerson, signIn } from "./seed.ts";
import { mouseClick, openEmailMenu, openFromEmailMenu, openTemplateNamed } from "./ui.ts";

/**
 * Where a dialog's focus starts: on its main button (or the field it marks), so Enter does what
 * the dialog is for; on the first control while that button is greyed, and on the button once it
 * can be pressed. Opened with the real mouse, answered from the keyboard.
 */

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hello {{ firstName }}</p>" },
};

test.use({ viewport: { width: 1280, height: 900 } });

test("Download a copy: the focus is on Download HTML once the HTML is there, and Enter downloads it", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  await signIn(page, owner);
  await openTemplateNamed(page, "booking.confirmed");
  await page.waitForLoadState("networkidle");
  // The HTML takes a moment: the main button is greyed when the dialog opens.
  await page.route(/\/v1\/preview/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.continue();
  });
  const dialog = await openFromEmailMenu(page, "Download a copy");
  const download = dialog.getByRole("button", { name: /^Download/ });
  await expect(download).toBeEnabled();
  await expect(download).toBeFocused();
  const [file] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
  expect(file.suggestedFilename()).toMatch(/\.html$/);
  // The scrolling middle never takes the focus, nor its ring.
  expect(
    await dialog.evaluate(
      (node) => node.contains(document.activeElement) && node !== document.activeElement,
    ),
  ).toBe(true);
});

test("Publish: opened with the mouse, Enter publishes once its checks are through", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  await signIn(page, owner);
  await openTemplateNamed(page, "booking.confirmed");
  await page.waitForLoadState("networkidle");
  const dialog = await openEmailPublish(page, "Booking confirmed");
  const publish = dialog.getByRole("button", { name: /^Publish Booking confirmed/ });
  await expect(publish).toBeEnabled();
  await expect(publish).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  const status = await asPerson(owner, owner.workspaces.Acme!, "GET", "/v1/drafts/status");
  expect(((await status.json()) as { publishedVersion: number | null }).publishedVersion).toBe(1);
});

test("Delete email: the focus starts on Cancel, never on the button that deletes", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const workspaceId = owner.workspaces.Acme!;
  await asPerson(owner, workspaceId, "PUT", "/v1/templates/welcome", {
    schema: { type: "object", properties: {} },
    sample: {},
    source: "editor",
    name: "Welcome",
    starter: "welcome",
  });
  await signIn(page, owner);
  await openTemplateNamed(page, "welcome");
  await page.waitForLoadState("networkidle");
  await openEmailMenu(page);
  await mouseClick(
    page,
    page
      .getByRole("menu", { name: "More for this email" })
      .getByRole("menuitem", { name: /^Delete email/ }),
  );
  const dialog = page.getByRole("dialog", { name: "Delete “Welcome”?" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  const kept = await asPerson(owner, workspaceId, "GET", "/v1/templates/welcome");
  expect(kept.status).toBe(200);
});
