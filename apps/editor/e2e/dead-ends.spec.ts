import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { asPerson, linkIn, mailTo, seedPerson, signIn } from "./seed.ts";
import { goTo, mouseClick, openEmailMenu, openTemplateNamed, switcher } from "./ui.ts";

/**
 * No dead ends, and nothing a manager can't read: an unknown address, a workspace you're not in,
 * many workspaces to switch between, a developers' page after the switch goes off, the invite
 * and sign-up forms, and the empty Emails page. Driven with the mouse, as a person would.
 */

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

/** Where the screens go, for a person to look at (set LIVERY_E2E_SHOTS to keep them). */
const SHOTS = process.env.LIVERY_E2E_SHOTS;

/** The screen at 1280 and at 390, then back at 1280. */
async function shots(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  await page.screenshot({ path: `${SHOTS}/d-${name}-1280.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/d-${name}-390.png` });
  await page.setViewportSize({ width: 1280, height: 860 });
}

test.use({ viewport: { width: 1280, height: 860 } });

test("an unknown address says Page not found, with the way back to your emails", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);

  await page.goto("/nowhere/at-all");

  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await shots(page, "page-not-found");
  await mouseClick(page, page.getByRole("link", { name: "Go to your emails" }));
  await expect(page.getByRole("heading", { name: "Emails", level: 1 })).toBeVisible();

  // Under a workspace too: the one page, not the shell around nothing.
  await page.goto(`/w/${person.workspaces.Acme!}/no-such-page`);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
});

test("a workspace you're not in says so and leads to your own, with nothing to retry", async ({
  page,
}) => {
  const theirs = await seedPerson({ Harbor: booking });
  const mine = await seedPerson({ Acme: booking });
  await signIn(page, mine);

  await page.goto(`/w/${theirs.workspaces.Harbor!}`);

  await expect(
    page.getByRole("heading", { name: "You don't have access to this workspace" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(page.getByText(mine.email)).toBeVisible();
  await shots(page, "no-access");
  await mouseClick(page, page.getByRole("link", { name: "Go to Acme" }));
  await expect(switcher(page)).toHaveAccessibleName("Workspace: Acme. Switch");
});

test("with many workspaces the switcher finds one by name, and New workspace stays in view", async ({
  page,
}) => {
  const names = [
    "Acme",
    "Birch Row",
    "Cedar Point",
    "Dune House",
    "Elm Court",
    "Fern Hill",
    "Glen Abbey",
    "Harbor Hotel",
    "Iris Lodge",
    "Juniper Inn",
  ];
  const person = await seedPerson(Object.fromEntries(names.map((name) => [name, booking])));
  await signIn(page, person);
  await expect(switcher(page)).toBeVisible();

  await mouseClick(page, switcher(page));
  const menu = page.getByRole("menu", { name: "Switch" });
  const find = menu.getByRole("searchbox", { name: "Find a workspace" });
  await expect(find).toBeFocused();
  await expect(menu.getByRole("menuitem", { name: "New workspace" })).toBeInViewport();
  await shots(page, "switcher-many");

  await page.keyboard.type("harb");
  await expect(menu.getByRole("menuitemradio")).toHaveText(["Harbor Hotel"]);
  await expect(menu.getByRole("menuitem", { name: "New workspace" })).toBeInViewport();
  await shots(page, "switcher-search");
  await mouseClick(page, menu.getByRole("menuitemradio", { name: "Harbor Hotel" }));
  await expect(switcher(page)).toHaveAccessibleName("Workspace: Harbor Hotel. Switch");

  // Nothing by that name says so.
  await mouseClick(page, switcher(page));
  await expect(find).toBeFocused();
  await page.keyboard.type("zzz");
  await expect(menu.getByRole("status")).toHaveText("No workspace called “zzz”.");
});

test("with a few workspaces the switcher has no search box", async ({ page }) => {
  const person = await seedPerson({ Acme: booking, Harbor: booking });
  await signIn(page, person);

  await mouseClick(page, switcher(page));

  const menu = page.getByRole("menu", { name: "Switch" });
  await expect(menu.getByRole("menuitemradio", { name: "Harbor" })).toBeVisible();
  await expect(menu.getByRole("searchbox")).toHaveCount(0);
});

test("switching developer details off on a developers' page goes to the nearest page that stays", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  const nav = page.getByRole("navigation", { name: "Main" });
  await mouseClick(page, nav.getByRole("button", { name: /^You\b/ }));
  await mouseClick(page, nav.getByRole("menuitemcheckbox", { name: "Show developer details" }));
  await page.keyboard.press("Escape");
  await goTo(page, "Settings");
  await mouseClick(
    page,
    page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Developer" }),
  );
  await expect(page).toHaveURL(/\/versions$/);

  await mouseClick(page, nav.getByRole("button", { name: /^You\b/ }));
  await mouseClick(page, nav.getByRole("menuitemcheckbox", { name: "Show developer details" }));

  await expect(page).toHaveURL(/\/details$/);
  await expect(
    page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Developer" }),
  ).toHaveCount(0);

  // On a page that stays, switching it off goes nowhere.
  await mouseClick(page, nav.getByRole("button", { name: /^You\b/ }));
  await mouseClick(page, nav.getByRole("menuitemcheckbox", { name: "Show developer details" }));
  await mouseClick(page, nav.getByRole("menuitemcheckbox", { name: "Show developer details" }));
  await expect(page).toHaveURL(/\/details$/);
});

test("the invite form says what the chosen role may do, and a pending invitation is sent again", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const invitee = `lin-${randomUUID().slice(0, 8)}@example.test`;
  await signIn(page, owner);
  await goTo(page, "People");

  await mouseClick(page, page.getByRole("button", { name: "Invite someone" }));
  const form = page.getByRole("form", { name: "Invite someone" });
  const role = form.getByLabel("Role", { exact: true });
  await expect(role).toHaveValue("editor");
  // Under the choice, in view before they send: no need to open the i.
  await expect(role).toHaveAccessibleDescription(
    "Changes emails and asks a Manager to publish them.",
  );
  await expect(
    form.getByText("Changes emails and asks a Manager to publish them.", { exact: true }),
  ).toBeVisible();
  await role.selectOption({ label: "Viewer" });
  await expect(role).toHaveAccessibleDescription("Looks at emails and sends themselves tests.");
  await expect(
    form.getByText("Looks at emails and sends themselves tests.", { exact: true }),
  ).toBeVisible();
  await shots(page, "invite-form");
  await form.getByLabel("Email address").fill(invitee);
  await mouseClick(page, form.getByRole("button", { name: "Send invitation" }));

  const pending = page
    .getByRole("list", { name: "Invited, not joined yet" })
    .getByRole("listitem")
    .filter({ hasText: invitee });
  await expect(pending).toContainText("Viewer");
  await mouseClick(
    page,
    pending.getByRole("button", { name: `Send the invitation to ${invitee} again` }),
  );
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText(
    `Sent the invitation to ${invitee} again.`,
  );
  await shots(page, "invitation-resent");
  await expect.poll(async () => (await mailTo(invitee)).length).toBe(2);
  // Still one invitation, as a Viewer.
  await expect(pending).toHaveCount(1);
  await expect(pending).toContainText("Viewer");
});

test("People shows each person's name with their address beneath; the Join button says what it waits for", async ({
  page,
  browser,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const invitee = `ana-${randomUUID().slice(0, 8)}@example.test`;
  await asPerson(owner, owner.workspaces.Acme!, "POST", "/v1/invitations", {
    email: invitee,
    role: "editor",
  });

  const theirs = await (await browser.newContext()).newPage();
  await theirs.setViewportSize({ width: 1280, height: 860 });
  await theirs.goto(await linkIn(invitee, "Join Acme"));
  const join = theirs.getByRole("button", { name: "Type your name to join" });
  await expect(join).toBeDisabled();
  await shots(theirs, "join-no-name");
  await theirs.getByLabel("Your name").fill("Ana Ruiz");
  await mouseClick(theirs, theirs.getByRole("button", { name: "Join Acme" }));
  await expect(theirs.getByRole("navigation", { name: "Main" })).toBeVisible();

  await signIn(page, owner);
  await goTo(page, "People");
  const row = page
    .getByRole("list", { name: "People" })
    .getByRole("listitem")
    .filter({ hasText: invitee });
  await expect(row).toContainText("Ana Ruiz");
  await expect(row.getByText("Ana Ruiz")).toBeVisible();
  await expect(row.getByText(invitee, { exact: true })).toBeVisible();
  // Nothing about developers' keys, with developer details off.
  await expect(page.getByRole("main")).not.toContainText(/\bkeys?\b/i);
  await row.getByRole("button", { name: `Remove ${invitee}` }).click();
  await expect(page.getByRole("alertdialog")).toHaveText(
    /Ana Ruiz loses access to this workspace at once\./,
  );
  await shots(page, "people-names");
});

test("signing up says what's missing under each field, in Livery's own words", async ({ page }) => {
  await page.goto("/sign-up");
  await expect(page.getByRole("heading", { name: "Sign up for Livery" })).toBeVisible();

  await mouseClick(page, page.getByRole("button", { name: "Sign up" }));

  await expect(page.getByText("Type your name or your business's name.")).toBeVisible();
  await expect(page.getByText("Type your email address.")).toBeVisible();
  await expect(page.getByText("Choose a password of at least 8 characters.")).toBeVisible();
  await shots(page, "sign-up-empty");

  await page.getByLabel("Your name or your business's name", { exact: true }).fill("Nora Bakes");
  await page.getByLabel("Email").fill("nora-at-example");
  await page.getByLabel("Password", { exact: true }).fill("short");
  await expect(page.getByText("Type your name or your business's name.")).toHaveCount(0);
  await expect(
    page.getByText("That doesn't look like an email address. Check it for typos."),
  ).toBeVisible();
  await expect(page.getByText("Use at least 8 characters.")).toBeVisible();
  await shots(page, "sign-up-problems");

  await page.getByLabel("Email").fill(`nora-${randomUUID().slice(0, 8)}@example.test`);
  await page.getByLabel("Password", { exact: true }).fill("correct horse battery staple");
  await mouseClick(page, page.getByRole("button", { name: "Sign up" }));
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("an empty Emails page offers Create your first email once", async ({ page }) => {
  const person = await seedPerson({});
  await signIn(page, person);
  const main = page.getByRole("main");
  await expect(main).toContainText(
    "Design your emails here. Publish one to make its changes live.",
  );

  // Getting started's first step is the one offer.
  await expect(main.getByText("Create your first email")).toHaveCount(1);
  await expect(main.getByRole("button", { name: "New email" })).toHaveCount(1);
  await shots(page, "emails-empty");

  // Dismissed, the empty page itself offers it.
  await mouseClick(page, main.getByRole("button", { name: "Dismiss" }));
  await expect(main.getByRole("heading", { name: "Create your first email" })).toBeVisible();
  await expect(main.getByRole("button", { name: "New email" })).toHaveCount(1);
  await shots(page, "emails-empty-dismissed");
});

test("Upload logo in Getting started opens Brand at the logo, with the file picker", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  const step = page
    .getByRole("list", { name: "Getting started steps" })
    .getByRole("listitem", { name: /^Add your logo/ });

  const picker = page.waitForEvent("filechooser");
  await mouseClick(page, step.getByRole("link", { name: "Upload logo" }));

  await expect(page).toHaveURL(/\/theme#field-logoUrl$/);
  await picker;
  const field = page.locator("#field-logoUrl");
  await expect(field).toBeInViewport();
  await expect(field).toHaveAttribute("data-arrived", "true");
  await expect(field.locator("button", { hasText: "Upload logo" })).toBeFocused();
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await shots(page, "brand-logo-arrived");
});

test("on a phone the header names the workspace", async ({ page }) => {
  const person = await seedPerson({ "Harbor Hotel": booking });
  await signIn(page, person);
  await page.setViewportSize({ width: 390, height: 844 });

  await expect(switcher(page)).toBeInViewport();
  await expect(switcher(page)).toContainText("Harbor Hotel");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/d-header-emails-390.png` });
  const name = switcher(page);
  // On an email's page too, beside its save status.
  await mouseClick(page, page.getByRole("main").getByRole("link", { name: /Booking confirmed/ }));
  await expect(page.getByRole("heading", { name: "Booking confirmed", level: 1 })).toBeVisible();
  await expect(name).toBeInViewport();
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/d-header-email-390.png` });
});

test("every row of an email's ⋯ menu has an icon, so the labels line up", async ({ page }) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");

  await openEmailMenu(page);

  const rows = page.getByRole("menu").getByRole("menuitem");
  await expect(rows.first()).toBeVisible();
  const count = await rows.count();
  expect(count).toBeGreaterThan(5);
  for (let index = 0; index < count; index += 1) {
    await expect(rows.nth(index).locator("svg")).toHaveCount(1);
  }
  await shots(page, "email-menu");
});
