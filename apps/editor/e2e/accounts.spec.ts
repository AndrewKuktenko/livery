import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { joinAs, linkIn, publishButton, seedPerson, signIn, signInWithLink } from "./seed.ts";
import { openMadeWorkspace, mouseClick, openFromHeader, switcher, switchTo } from "./ui.ts";

/**
 * Accounts own Workspaces (docs/adr/0048): the Account area, its switcher, and people who work in
 * one Workspace only. Driven with the mouse, as a person would.
 */

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

/** Where the screens go, for a person to look at (set LIVERY_E2E_SHOTS to keep them). */
const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test.use({ viewport: { width: 1280, height: 800 } });

test("an Owner creates a second Workspace and invites a Manager, who sees only that Workspace", async ({
  page,
  browser,
}) => {
  const owner = await seedPerson({ Stayline: booking });
  const manager = `manager-${randomUUID().slice(0, 8)}@example.test`;
  await signIn(page, owner);

  // The switcher leads to the Account: every Workspace in it.
  await mouseClick(page, switcher(page));
  await shot(page, "switcher-open");
  const menu = page.getByRole("menu", { name: "Switch" });
  await mouseClick(page, menu.getByRole("menuitemradio", { name: /Every workspace and person/ }));
  await expect(page.getByRole("heading", { name: "Workspaces", level: 1 })).toBeVisible();
  const workspaces = page.getByRole("list", { name: "Workspaces" });
  await expect(workspaces.getByRole("listitem")).toHaveCount(1);
  await expect(workspaces).toContainText("Stayline");
  await shot(page, "account-workspaces");

  await mouseClick(page, page.getByRole("button", { name: "New workspace" }));
  await page.getByLabel("Name", { exact: true }).fill("Maple Court");
  await shot(page, "account-new-workspace");
  await mouseClick(page, page.getByRole("button", { name: "Create workspace" }));
  await openMadeWorkspace(page, "Maple Court");
  await expect(switcher(page)).toHaveAccessibleName("Workspace: Maple Court. Switch");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();

  // Back in the Account, its People: invite the building's manager into Maple Court.
  await switchTo(page, "Op", true);
  await expect(workspaces.getByRole("listitem")).toHaveCount(2);
  await mouseClick(
    page,
    page.getByRole("navigation", { name: "Account" }).getByRole("link", { name: "People" }),
  );
  await expect(page.getByRole("heading", { name: "People", level: 1 })).toBeVisible();
  await mouseClick(page, page.getByRole("button", { name: "Invite someone" }));
  const form = page.getByRole("form", { name: "Invite someone" });
  await form.getByLabel("Email address").fill(manager);
  await form.getByLabel("Workspace").selectOption({ label: "Maple Court" });
  // Starts at Editor, here as in a workspace's own People: the lesser role unless they say more.
  await expect(form.getByLabel("Role", { exact: true })).toHaveValue("editor");
  await form.getByLabel("Role", { exact: true }).selectOption({ label: "Manager" });
  await shot(page, "account-people-invite");
  await mouseClick(page, form.getByRole("button", { name: "Send invitation" }));
  await expect(page.getByRole("status")).toContainText(
    `Invited ${manager} to Maple Court as a Manager.`,
  );

  // The manager joins from the email, in their own browser, in one step.
  const theirs = await (
    await browser.newContext({ viewport: { width: 1280, height: 800 } })
  ).newPage();
  await theirs.goto(await linkIn(manager, "Join Maple Court"));
  await expect(theirs.getByRole("heading", { name: "Join Maple Court" })).toBeVisible();
  await theirs.getByLabel("Your name").fill("Mo");
  await mouseClick(theirs, theirs.getByRole("button", { name: "Join Maple Court" }));

  // Maple Court is all they see of Op's Account: no Stayline. (Signing up gave them an empty
  // Account of their own, #77; how the switcher shows it is the editor's to decide.)
  const banner = theirs.getByRole("banner");
  await expect(theirs.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(banner).toContainText("Maple Court");
  await expect(theirs.getByText("Stayline")).toHaveCount(0);
  await shot(theirs, "manager-only-their-workspace");
  // The Account's address takes them home, to Maple Court.
  const accountPath = new URL(page.url()).pathname.replace(/\/people$/, "");
  await theirs.goto(accountPath);
  await expect(banner).toContainText("Maple Court");
  await expect(theirs.getByRole("heading", { name: "Workspaces", level: 1 })).toHaveCount(0);

  // The Owner sees them in People, with their Role in Maple Court.
  await page.reload();
  const row = page.getByRole("list", { name: "People" }).getByRole("listitem").filter({
    hasText: manager,
  });
  await expect(row).toContainText("Maple Court · Manager");
  await shot(page, "account-people");
});

test("an Owner makes an Editor an Admin of the Account, who then manages every Workspace", async ({
  page,
}) => {
  const owner = await seedPerson({ Stayline: booking, "Harbor Lodge": booking });
  const editor = await joinAs(owner, "Stayline", "editor");
  await signIn(page, owner);
  await switchTo(page, "Op", true);
  await mouseClick(page, page.getByRole("link", { name: "People" }));

  const row = page.getByRole("list", { name: "People" }).getByRole("listitem").filter({
    hasText: editor.email,
  });
  await expect(row).toContainText("Stayline · Editor");
  await mouseClick(page, row.getByRole("button", { name: `More for ${editor.email}` }));
  await mouseClick(page, page.getByRole("menuitem", { name: "Make account admin" }));
  const confirm = row.getByRole("alertdialog");
  await expect(confirm).toContainText("they manage every workspace");
  await shot(page, "account-make-admin");
  await mouseClick(page, confirm.getByRole("button", { name: "Confirm" }));
  await expect(page.getByRole("status")).toContainText(`${editor.email} is now an account admin.`);
  await expect(row).toContainText("Account admin");

  // Signed in, they reach the Account and Harbor Lodge, which they were never invited to.
  await page.getByRole("button", { name: "Sign out" }).click();
  await signInWithLink(page, editor.email);
  await mouseClick(page, switcher(page));
  const menu = page.getByRole("menu", { name: "Switch" });
  await expect(
    menu.getByRole("menuitemradio", { name: /^Op Every workspace and person/ }),
  ).toBeVisible();
  await mouseClick(page, menu.getByRole("menuitemradio", { name: "Harbor Lodge" }));
  await expect(switcher(page)).toHaveAccessibleName("Workspace: Harbor Lodge. Switch");
  // As a Manager there: an email's Publish is theirs, not "Ask a Manager".
  // Aimed again if Getting started moved the list under the mouse as Emails loaded.
  await openFromHeader(
    page,
    page.getByRole("main").getByRole("link", { name: /^Booking confirmed/ }),
    publishButton(page),
  );
});

test("the Account area fits a phone: no sideways scroll, and its pages behind the Menu button", async ({
  page,
}) => {
  const owner = await seedPerson({ Stayline: booking });
  await signIn(page, owner);
  await switchTo(page, "Op", true);
  await page.setViewportSize({ width: 390, height: 844 });
  const width = () => page.evaluate(() => document.documentElement.scrollWidth);
  await expect(page.getByRole("heading", { name: "Workspaces", level: 1 })).toBeVisible();
  expect(await width()).toBeLessThanOrEqual(390);
  await shot(page, "account-workspaces-phone");
  await mouseClick(page, page.getByRole("button", { name: "Menu" }));
  await mouseClick(
    page,
    page.getByRole("navigation", { name: "Account" }).getByRole("link", { name: "People" }),
  );
  await expect(page.getByRole("heading", { name: "People", level: 1 })).toBeVisible();
  expect(await width()).toBeLessThanOrEqual(390);
  await shot(page, "account-people-phone");
});

test("an Owner adds an account admin by email, and removes a person from the Account", async ({
  page,
}) => {
  const owner = await seedPerson({ Stayline: booking, "Harbor Lodge": booking });
  const editor = await joinAs(owner, "Stayline", "editor");
  await signIn(page, owner);
  await switchTo(page, "Op", true);
  await mouseClick(page, page.getByRole("link", { name: "People" }));
  const people = page.getByRole("list", { name: "People" });
  await expect(people.locator("> li")).toHaveCount(2);

  // Someone new: an address is all it takes, and joining will make them an admin.
  const address = `grace-${randomUUID().slice(0, 8)}@example.com`;
  await mouseClick(page, page.getByRole("button", { name: "Add account admin" }));
  const add = page.getByRole("dialog", { name: "Add an account admin" });
  await expect(add).toContainText("manages every workspace in Op");
  await mouseClick(page, add.getByRole("button", { name: "Add admin" }));
  await expect(add.getByRole("alert")).toContainText("Type their email address");
  await mouseClick(page, add.getByLabel("Their email address"));
  await page.keyboard.type(address);
  await shot(page, "b-add-account-admin-1280");
  await mouseClick(page, add.getByRole("button", { name: "Add admin" }));
  await expect(add).toBeHidden();
  await expect(page.getByRole("status")).toContainText(`Invited ${address} as an account admin.`);
  const waiting = page.getByRole("list", { name: "Invited, not joined yet" }).getByRole("listitem");
  await expect(waiting.filter({ hasText: address })).toContainText("Account admin · invited by");
  await mouseClick(page, page.getByRole("button", { name: "Dismiss" }));

  // Someone already here is made one at once.
  await mouseClick(page, page.getByRole("button", { name: "Add account admin" }));
  await mouseClick(page, add.getByLabel("Their email address"));
  await page.keyboard.type(editor.email);
  await expect(add).toContainText("They're in this account already");
  await mouseClick(page, add.getByRole("button", { name: "Add admin" }));
  const row = people.locator("> li").filter({ hasText: editor.email });
  await expect(row).toContainText("Account admin");
  await mouseClick(page, page.getByRole("button", { name: "Dismiss" }));

  // Removed from the Account: asked first, then gone from the list.
  await mouseClick(page, row.getByRole("button", { name: `More for ${editor.email}` }));
  await mouseClick(page, page.getByRole("menuitem", { name: "Remove from account" }));
  const confirm = page.getByRole("dialog", { name: `Remove ${editor.email} from Op?` });
  await expect(confirm).toContainText("They lose every workspace in this account.");
  await shot(page, "b-remove-person-1280");
  await mouseClick(page, confirm.getByRole("button", { name: "Remove" }));
  await expect(page.getByRole("status")).toContainText(`Removed ${editor.email} from Op.`);
  await expect(people.locator("> li")).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "b-account-people-390");
});
