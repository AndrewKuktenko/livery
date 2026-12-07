import { expect, test, type Locator, type Page } from "@playwright/test";
import { seedStayline } from "../../reference-app/src/workspace.ts";
import { apiUrl, seedPerson, signIn } from "./seed.ts";
import { switchTo } from "./ui.ts";

test.use({ viewport: { width: 1440, height: 900 } });

/**
 * Stayline as the reference app seeds it: one Account, a Workspace per property, each with its
 * own Brand. Returns the Workspaces by slug, the Owner signed in.
 */
async function openStayline(page: Page) {
  const person = await seedPerson({});
  const { workspaces } = await seedStayline({
    baseUrl: apiUrl,
    fetch: globalThis.fetch,
    operator: person,
  });
  await signIn(page, person);
  return workspaces;
}

/** A real mouse click in the middle of `target`, scrolled into view first as a person would. */
async function mouseClick(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** A Workspace's Brand page, loaded. */
async function openBrand(page: Page, workspaceId: string) {
  await page.goto(`/w/${workspaceId}/theme`);
  const main = page.getByRole("main");
  await expect(main.getByLabel("Primary colour", { exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
  return main;
}

test("a colour reads as its name and where it comes from; its code shows once its picker opens", async ({
  page,
}) => {
  const workspaces = await openStayline(page);
  const main = await openBrand(page, workspaces["metro-suites"].workspaceId);
  const primary = main.getByLabel("Primary colour", { exact: true });
  await expect(primary).toHaveText(/^Dark teal\s*set here$/);
  await expect(main.getByLabel("Background colour", { exact: true })).toHaveText(
    /^Light grey\s*the default$/,
  );
  await expect(main.getByRole("textbox", { name: "Primary colour" })).toHaveCount(0);
  await mouseClick(page, primary);
  const code = main.getByRole("textbox", { name: "Primary colour" });
  await expect(code).toBeFocused();
  await expect(code).toHaveValue(/^#[0-9a-f]{6}$/);
});

test("each property is a Workspace with a Brand of its own: switching to another shows its colour, and none says who else gets it", async ({
  page,
}) => {
  const workspaces = await openStayline(page);
  const metro = await openBrand(page, workspaces["metro-suites"].workspaceId);
  await expect(metro.getByLabel("Primary colour", { exact: true })).toHaveText(/^Dark teal/);

  await switchTo(page, "Harbor Lodge");
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: /^Brand/ })
    .click();
  const harbor = page.getByRole("main");
  await expect(harbor.getByLabel("Primary colour", { exact: true })).not.toHaveText(/^Dark teal/);
  await expect(harbor.getByLabel("Sender name", { exact: true })).toHaveValue("Harbor Lodge");
  // One Workspace, one Brand: nothing about other levels or who else gets a field.
  await expect(harbor).not.toContainText(/company-wide|hotels?\b|brands\b|Who gets what/i);
});
