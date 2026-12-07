import { expect, test, type Page } from "@playwright/test";
import { asPerson, joinAs, linkIn, seedPerson, signIn, signInWithLink } from "./seed.ts";
import { openMadeWorkspace, goTo, mouseClick, switcher, tab } from "./ui.ts";

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

function nav(page: Page) {
  return page.getByRole("navigation", { name: "Main" });
}

test("the sign-in page offers an emailed link, and a password tried after one says why it fails", async ({
  page,
}) => {
  // Not yet proven: the first link proves the address and clears the password (ADR 0024).
  const person = await seedPerson({ Acme: booking }, { proven: false });
  await page.goto("/");
  await expect(page.getByRole("main")).toContainText("We'll email you a link that signs you in.");
  await page.getByLabel("Email").fill(person.email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText(
    "We emailed a sign-in link",
  );
  await page.goto(await linkIn(person.email, "Sign in to Livery"));
  await expect(nav(page)).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Livery" })).toBeVisible();

  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password", { exact: true }).fill(person.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "This email address signs in with emailed links",
  );
});

test("the Account's Owner renames the Workspace in Settings › Details; an Editor sees the name only", async ({
  page,
}) => {
  const owner = await seedPerson({ "Acme Property Managment": booking });
  await signIn(page, owner);
  await nav(page).getByRole("link", { name: "Settings" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Acme Property Management");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await expect(switcher(page)).toHaveAccessibleName("Workspace: Acme Property Management. Switch");
  // The name is the Workspace's own: renaming it leaves nothing to publish.
  await expect(
    page.getByRole("banner").getByText("Your fields are live", { exact: true }),
  ).toBeVisible();

  const editor = await joinAs(owner, "Acme Property Managment", "editor");
  await page.getByRole("button", { name: "Sign out" }).click();
  await signInWithLink(page, editor.email);
  await nav(page).getByRole("link", { name: "Settings" }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Acme Property Management");
  await expect(page.getByLabel("Name", { exact: true })).not.toBeEditable();
  await expect(page.getByRole("main")).toContainText("Only Managers change these.");
});

test("Editors get no Audit log link, and its page says who reads it, with nothing to retry", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const editor = await joinAs(owner, "Acme", "editor");
  await signInWithLink(page, editor.email);

  await goTo(page, "Settings");
  await expect(tab(page, "People")).toBeVisible();
  await expect(tab(page, "Audit log")).toHaveCount(0);
  await page.goto(`/w/${owner.workspaces.Acme!}/audit`);
  await expect(page.getByRole("main")).toContainText("Only Managers read the audit log");
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
});

test("a key's name stops at the most the API stores", async ({ page }) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await goTo(page, "Keys");

  const sending = page.getByRole("form", { name: "For sending from your app" });
  await sending.getByRole("button", { name: "Give it a name" }).click();
  const name = sending.getByLabel("Name", { exact: true });
  await name.fill("Production web app (eu-west-1) primary deployment key");
  await expect(name).toHaveValue("Production web app (eu-west-1) p");
});

test("on a phone nothing runs off the side, and the menu shows all of itself over a dimmed page", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  const workspaceId = person.workspaces.Acme!;
  // A long name, as a building's can be.
  await asPerson(person, workspaceId, "PATCH", "/v1/workspace", {
    name: "The Grand Palace Hotel and Spa (Formerly the Royal)",
  });
  await signIn(page, person);
  await page.setViewportSize({ width: 390, height: 844 });
  const width = () => page.evaluate(() => document.documentElement.scrollWidth);

  for (const path of ["", "theme", "templates/booking.confirmed", "details", "versions"]) {
    await page.goto(`/w/${workspaceId}/${path}`);
    await expect(page.getByRole("main")).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await width(), path).toBeLessThanOrEqual(390);
  }

  await page.getByRole("button", { name: "Menu" }).click();
  await expect(nav(page).getByRole("button", { name: "Sign out" })).toBeInViewport();
});

test("the Brand of a Workspace with no emails previews a sample email in it", async ({ page }) => {
  const person = await seedPerson({ Acme: booking });
  const created = await asPerson(person, person.workspaces.Acme!, "GET", "/v1/workspaces");
  expect(created.ok).toBe(true);
  await signIn(page, person);
  await mouseClick(page, switcher(page));
  await mouseClick(page, page.getByRole("menuitem", { name: "New workspace" }));
  await page.getByLabel("Name", { exact: true }).fill("Empty");
  await mouseClick(page, page.getByRole("button", { name: "Create workspace" }));
  await openMadeWorkspace(page, "Empty");
  await nav(page).getByRole("link", { name: "Brand" }).click();

  // Brand previews a sample email in it, with nothing to pick, emails or not.
  const preview = page.getByRole("region", { name: "Preview" });
  await expect(preview).toContainText("a sample email");
  await expect(preview.getByLabel("Preview email")).toHaveCount(0);
  await expect(preview.getByRole("group", { name: "Show the email" })).toBeVisible();
  await expect(preview.frameLocator("iframe").getByText("Welcome aboard!")).toBeVisible();
});
