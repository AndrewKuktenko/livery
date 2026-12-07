import { expect, test, type Page } from "@playwright/test";
import { asPerson, seedPerson, signIn } from "./seed.ts";
import { goTo, mouseClick, openEmailMenu, openTemplateNamed } from "./ui.ts";

/**
 * Delete email under the email's ⋯ (#73, docs/adr/0064): the confirmation says whether it's live,
 * and an email your developers push can't be deleted here. Driven with the real mouse.
 */

test.use({ viewport: { width: 1280, height: 900 } });

const SHOTS = process.env.LIVERY_E2E_SHOTS;

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Your booking", body: "<p>Booked</p>" },
};

async function openMenu(page: Page) {
  await openEmailMenu(page);
  return page.getByRole("menu", { name: "More for this email" });
}

test("a Manager deletes a live email: the confirmation says it's live, and it leaves Emails", async ({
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
  const published = await asPerson(owner, workspaceId, "POST", "/v1/publish", {
    only: { templates: ["welcome"] },
  });
  expect(published.status).toBe(201);
  await signIn(page, owner);
  await openTemplateNamed(page, "welcome");
  await page.waitForLoadState("networkidle");

  const menu = await openMenu(page);
  await mouseClick(page, menu.getByRole("menuitem", { name: /^Delete email/ }));
  const dialog = page.getByRole("dialog", { name: "Delete “Welcome”?" });
  await expect(dialog).toContainText("This email is live.");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/delete-live-email.png` });
  await mouseClick(page, dialog.getByRole("button", { name: "Delete email" }));

  // Back on Emails, without it.
  await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}/?$`));
  await expect(page.getByRole("main").getByRole("link", { name: /^Welcome/ })).toHaveCount(0);
  await expect(
    page.getByRole("main").getByRole("link", { name: /^Booking confirmed/ }),
  ).toBeVisible();
  await expect(asPerson(owner, workspaceId, "GET", "/v1/templates/welcome")).rejects.toThrow(/404/);
});

test("an email nobody published is deleted for good; one your developers push can't be", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const workspaceId = owner.workspaces.Acme!;
  await asPerson(owner, workspaceId, "PUT", "/v1/templates/receipt", {
    schema: { type: "object", properties: {} },
    sample: {},
    source: "editor",
    name: "Receipt",
    starter: "receipt",
  });
  await signIn(page, owner);

  await openTemplateNamed(page, "booking.confirmed");
  await page.waitForLoadState("networkidle");
  const pushed = await openMenu(page);
  const item = pushed.getByRole("menuitem", { name: /^Delete email/ });
  await expect(item).toBeDisabled();
  await expect(item).toContainText("Your developers manage this email");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/delete-code-email.png` });
  await page.keyboard.press("Escape");

  await goTo(page, "Emails");
  await openTemplateNamed(page, "receipt");
  await page.waitForLoadState("networkidle");
  const menu = await openMenu(page);
  await mouseClick(page, menu.getByRole("menuitem", { name: /^Delete email/ }));
  const dialog = page.getByRole("dialog", { name: "Delete “Receipt”?" });
  await expect(dialog).toContainText("never been published");
  // Cancel keeps it.
  await mouseClick(page, dialog.getByRole("button", { name: "Cancel" }));
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Receipt", level: 1 })).toBeVisible();

  const again = (await openMenu(page)).getByRole("menuitem", { name: /^Delete email/ });
  // The menu opens where it stays: it doesn't move under the mouse a moment later.
  const opened = await again.boundingBox();
  await page.waitForTimeout(150);
  expect(await again.boundingBox()).toEqual(opened);
  await mouseClick(page, again);
  await mouseClick(page, dialog.getByRole("button", { name: "Delete email" }));
  await expect(page.getByRole("main").getByRole("link", { name: /^Receipt/ })).toHaveCount(0);
});
