import { expect, test, type Page } from "@playwright/test";
import { publish, publishButton, seedPerson, signIn } from "./seed.ts";
import {
  openMadeWorkspace,
  backToCanvas,
  bodyHtml,
  goTo,
  layoutCode,
  mouseClick,
  openTemplateNamed,
  pageState,
  SENT_EMAIL,
  switcher,
  WAITING,
} from "./ui.ts";

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

function preview(page: Page) {
  return page.frameLocator(SENT_EMAIL);
}

/** The sent email, in the designer's Inbox view. */
async function openPreview(page: Page): Promise<void> {
  await page
    .getByRole("region", { name: "Email designer" })
    .getByRole("group", { name: "Preview width" })
    .getByRole("button", { name: "Inbox", exact: true })
    .click();
}

async function closePreview(page: Page): Promise<void> {
  await backToCanvas(page);
}

test("a draft that stops rendering keeps the last email in view under what's wrong", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  await openPreview(page);
  await expect(preview(page).getByText("Hi Ada")).toBeVisible();
  await closePreview(page);

  // Mid-edit: an unclosed output tag.
  let body = await bodyHtml(page);
  await body.fill("<p>Hi {{ firstName </p>");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await openPreview(page);
  await expect(page.getByText("This draft can't be published")).toBeVisible();
  await expect(
    page.getByText(
      "This is how the email looked before the problem above. Fix it to see your latest changes.",
    ),
  ).toBeVisible();
  await expect(preview(page).getByText("Hi Ada")).toBeVisible();
  await closePreview(page);

  // The canvas is back: its text's HTML view opened again.
  body = await bodyHtml(page);
  await body.fill("<p>Hello {{ firstName }}</p>");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await openPreview(page);
  await expect(preview(page).getByText("Hello Ada")).toBeVisible();
  await expect(page.getByText("This draft can't be published")).toBeHidden();
});

test("the switcher's New workspace opens the Account's Workspaces, which makes another", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);

  await mouseClick(page, switcher(page));
  await mouseClick(page, page.getByRole("menuitem", { name: "New workspace" }));
  await expect(page.getByRole("heading", { name: "Workspaces", level: 1 })).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Globex");
  await mouseClick(page, page.getByRole("button", { name: "Create workspace" }));
  await openMadeWorkspace(page, "Globex");

  await expect(switcher(page)).toHaveAccessibleName("Workspace: Globex. Switch");
  // Once: on Getting started's first step.
  await expect(page.getByRole("main").getByText("Create your first email")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "New email" })).toHaveCount(1);
});

test("on a phone the navigation sits behind a menu button, and following a link closes it", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await page.setViewportSize({ width: 390, height: 844 });

  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav).toBeHidden();
  await page.getByRole("button", { name: "Menu" }).click();
  await expect(nav).toBeVisible();
  await goTo(page, "Theme");
  await expect(page.getByRole("heading", { name: "Brand", level: 1 })).toBeVisible();
  await expect(nav).toBeHidden();
});

test("the header says whether the open page is live, and an email's Publish waits for a change", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  const header = page.getByRole("banner");

  // Emails says nothing in the header: each row says its own. No Version, no Publish there.
  await expect(pageState(page)).toHaveCount(0);
  await expect(header).not.toContainText(/Version \d/);
  await expect(header.getByRole("button", { name: /^Publish/ })).toHaveCount(0);
  expect(await publish(page)).toContain("Published Version 1");

  await openTemplateNamed(page, "booking.confirmed");
  await expect(pageState(page)).toHaveText("Live");
  await expect(publishButton(page)).toBeDisabled();
  await (await bodyHtml(page)).fill("<p>Hello {{ firstName }}</p>");
  await expect(header).toContainText(WAITING);
  await expect(publishButton(page)).toBeEnabled();

  // The Layout code counts as the Brand's, and publishes from it.
  await publish(page);
  await expect(pageState(page)).toHaveText("Live");
  await goTo(page, "Layout");
  const layout = await layoutCode(page);
  await layout.fill((await layout.inputValue()).replace("16px", "17px"));
  await expect(header).toContainText(WAITING);
  await goTo(page, "Theme");
  await expect(pageState(page)).toHaveText("1 change not live yet");
});

test("a new workspace starts with nothing waiting", async ({ page }) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await mouseClick(page, switcher(page));
  await mouseClick(page, page.getByRole("menuitem", { name: "New workspace" }));
  await page.getByLabel("Name", { exact: true }).fill("Globex");
  await mouseClick(page, page.getByRole("button", { name: "Create workspace" }));
  await openMadeWorkspace(page, "Globex");
  await expect(switcher(page)).toHaveAccessibleName("Workspace: Globex. Switch");
  for (const [where, live] of [
    ["Theme", "Brand is live"],
    ["Details", "Your fields are live"],
  ] as const) {
    await goTo(page, where);
    await expect(pageState(page)).toHaveText(live);
  }
});
