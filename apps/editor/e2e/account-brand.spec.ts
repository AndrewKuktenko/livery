import { expect, test, type Page } from "@playwright/test";
import { asPerson, seedPerson, signIn } from "./seed.ts";
import {
  openMadeWorkspace,
  goTo,
  mouseClick,
  showDeveloperDetails,
  switchTo,
  switcher,
} from "./ui.ts";

/**
 * Account › Brand (#73, docs/adr/0063): the Brand new workspaces start with, in the workspace
 * Brand's form; and each workspace's ID for developers (docs/adr/0062).
 */

test.use({ viewport: { width: 1280, height: 900 } });

const SHOTS = process.env.LIVERY_E2E_SHOTS;

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Your booking", body: "<p>Booked</p>" },
};

function accountNav(page: Page) {
  return page.getByRole("navigation", { name: "Account" });
}

test("an Owner sets the Account's Brand, and a workspace made afterwards starts with it", async ({
  page,
}) => {
  const owner = await seedPerson({ Stayline: booking });
  await signIn(page, owner);
  await switchTo(page, "Op", true);
  await mouseClick(page, accountNav(page).getByRole("link", { name: "Brand" }));
  await expect(page.getByRole("heading", { name: "Brand", level: 1 })).toBeVisible();

  // Said on the page, since it's needed before changing anything.
  await expect(page.getByText("Workspaces you already have keep their own Brand.")).toBeVisible();
  // The workspace Brand's form: an empty colour shows Livery's default, named, with Darker and
  // Lighter, and the sample shows the page colour around the card.
  const background = page.getByRole("button", { name: "Background colour", exact: true });
  await expect(background).toContainText("the default");
  const adjust = page.getByRole("group", { name: "Adjust Background colour" });
  await mouseClick(page, adjust.getByRole("button", { name: "Darker" }));
  await expect(background).toContainText("set here");
  // The colour in words, its code once the picker is asked for.
  const primary = page.getByRole("button", { name: "Primary colour", exact: true });
  await mouseClick(page, primary);
  await page.keyboard.type("#7a2e8c");
  await page.getByRole("textbox", { name: "Sender name", exact: true }).fill("Op Hotels");
  await expect(page.getByRole("status").filter({ hasText: "Saved" }).first()).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Your Brand on an email" }).getByText("Op Hotels"),
  ).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/account-brand.png`, fullPage: true });
  // It fits a phone: no sideways scroll.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/account-brand-phone.png`, fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  // A new workspace has it as its own Brand.
  await mouseClick(page, accountNav(page).getByRole("link", { name: "Workspaces" }));
  await mouseClick(page, page.getByRole("button", { name: "New workspace" }));
  await page.getByLabel("Name", { exact: true }).fill("Maple Court");
  await mouseClick(page, page.getByRole("button", { name: "Create workspace" }));
  await openMadeWorkspace(page, "Maple Court");
  await expect(switcher(page)).toHaveAccessibleName("Workspace: Maple Court. Switch");
  await goTo(page, "Brand");
  await expect(page.getByRole("textbox", { name: "Sender name", exact: true })).toHaveValue(
    "Op Hotels",
  );
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/new-workspace-brand.png`, fullPage: true });

  // Its own drafts, copied; Stayline, made before, keeps its own.
  const stayline = owner.workspaces.Stayline!;
  const listed = await asPerson(owner, stayline, "GET", "/v1/workspaces");
  const { workspaces } = (await listed.json()) as {
    workspaces: { workspaceId: string; name: string }[];
  };
  const maple = workspaces.find((w) => w.name === "Maple Court")!.workspaceId;
  const fieldsOf = async (workspaceId: string) =>
    (
      (await (await asPerson(owner, workspaceId, "GET", "/v1/theme")).json()) as {
        fields: Record<string, { value: string; source: string }>;
      }
    ).fields;
  expect((await fieldsOf(maple)).primaryColor).toMatchObject({
    value: "#7a2e8c",
    source: "workspace",
  });
  expect((await fieldsOf(stayline)).senderName?.source).toBe("default");
});

test("each workspace's ID for developers: on Account › Keys, and changed on Settings › Details", async ({
  page,
}) => {
  const owner = await seedPerson({ "Harbor Lodge": booking });
  await signIn(page, owner);

  // Details shows it only with developer details on.
  await goTo(page, "Details");
  await expect(page.getByRole("heading", { name: "Workspace ID for developers" })).toHaveCount(0);
  await showDeveloperDetails(page);
  const card = page.getByRole("region", { name: "Workspace ID for developers" });
  // The first workspace's ID came from the name signing up gave: Op.
  await expect(card.locator("code")).toHaveText("op");
  await mouseClick(page, card.getByRole("button", { name: "Change" }));
  await card.getByLabel("Workspace ID", { exact: true }).fill("Harbor Lodge");
  await expect(card).toContainText("Lowercase letters and numbers");
  await expect(card.getByRole("button", { name: "Save" })).toBeDisabled();
  await card.getByLabel("Workspace ID", { exact: true }).fill("harbor-lodge");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/workspace-id.png`, fullPage: true });
  await mouseClick(page, card.getByRole("button", { name: "Save" }));
  await expect(card.locator("code")).toHaveText("harbor-lodge");

  await switchTo(page, "Op", true);
  await mouseClick(page, accountNav(page).getByRole("link", { name: "Keys" }));
  const ids = page.getByRole("list", { name: "Workspace IDs" });
  await expect(ids.getByRole("listitem").filter({ hasText: "Harbor Lodge" })).toContainText(
    "harbor-lodge",
  );
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/account-keys-ids.png`, fullPage: true });
});
