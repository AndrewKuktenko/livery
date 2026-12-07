import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { asPerson, seedPerson, signIn } from "./seed.ts";
import { mouseClick, switcher, switchTo } from "./ui.ts";

/**
 * The Account area (docs/adr/0048, 0075): the same You menu and phone Menu drawer as a Workspace,
 * pending invitations, a warning before a second workspace of one name, and Owners deleting the
 * Account. Driven with the mouse, as a person would.
 */

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test.use({ viewport: { width: 1280, height: 800 } });

test("the Account area has a Workspace's You menu, and on a phone its Menu drawer", async ({
  page,
}) => {
  const owner = await seedPerson({ Stayline: booking });
  await signIn(page, owner);
  await switchTo(page, "Op", true);
  const nav = page.getByRole("navigation", { name: "Account" });

  // You, at the foot of the navigation: who's signed in, Notifications, developer details.
  await mouseClick(page, nav.getByRole("button", { name: /^You\b/ }));
  await expect(page.getByText(`Signed in as ${owner.email}`)).toBeVisible();
  await expect(
    page.getByRole("menuitemcheckbox", { name: "Show developer details" }),
  ).toBeVisible();
  await shot(page, "account-you-menu");
  await mouseClick(page, page.getByRole("menuitem", { name: /^Notifications/ }));
  await expect(page.getByRole("heading", { name: "Notifications", level: 1 })).toBeVisible();

  // On a phone: one Menu button, a drawer with the switcher and the pages, closed by a link.
  await switchTo(page, "Op", true);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(nav).toBeHidden();
  await shot(page, "account-390");
  await mouseClick(page, page.getByRole("button", { name: "Menu" }));
  await expect(nav).toBeVisible();
  await expect(nav.getByRole("button", { name: /^Account: Op\. Switch$/ })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Sign out" })).toBeVisible();
  await shot(page, "account-390-menu");
  await mouseClick(page, nav.getByRole("link", { name: /^People/ }));
  await expect(page.getByRole("heading", { name: "People", level: 1 })).toBeVisible();
  await expect(nav).toBeHidden();
});

test("pending invitations show in Workspaces and People, and a second workspace of one name is warned about", async ({
  page,
}) => {
  const owner = await seedPerson({ "Maple Court": booking });
  const invitee = `waiting-${randomUUID().slice(0, 8)}@example.test`;
  await asPerson(owner, owner.workspaces["Maple Court"]!, "POST", "/v1/invitations", {
    email: invitee,
    role: "editor",
  });
  await signIn(page, owner);
  await switchTo(page, "Op", true);

  const workspaces = page.getByRole("list", { name: "Workspaces" });
  await expect(workspaces.getByRole("listitem").filter({ hasText: "Maple Court" })).toContainText(
    "1 invited, not joined yet",
  );

  // Another "Maple Court": allowed, but said before it's made, and told apart once it is.
  await mouseClick(page, page.getByRole("button", { name: "New workspace" }));
  const form = page.getByRole("form", { name: "New workspace" });
  await form.getByLabel("Name", { exact: true }).fill("maple court");
  await expect(form.getByRole("status")).toContainText(
    "Op already has a workspace called “Maple Court”. You can make another",
  );
  await shot(page, "account-duplicate-name");

  const nav = page.getByRole("navigation", { name: "Account" });
  await mouseClick(page, nav.getByRole("link", { name: /^People/ }));
  const pending = page.getByRole("list", { name: "Invited, not joined yet" });
  await expect(pending.getByRole("listitem").filter({ hasText: invitee })).toContainText(
    `Maple Court · Editor · invited by Op (${owner.email})`,
  );
  await shot(page, "account-people-invited");
  await mouseClick(
    page,
    pending.getByRole("button", { name: `Cancel the invitation to ${invitee}` }),
  );
  await expect(pending).toBeHidden();
});

test("an Owner deletes the Account by typing its name", async ({ page }) => {
  const owner = await seedPerson({ "Maple Court": booking });
  await signIn(page, owner);
  await switchTo(page, "Op", true);
  const nav = page.getByRole("navigation", { name: "Account" });
  await expect(nav.getByRole("link", { name: /^Plan/ })).toBeVisible();

  await mouseClick(page, nav.getByRole("link", { name: /^Settings/ }));
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await mouseClick(page, page.getByRole("button", { name: "Delete account…" }));
  const confirm = page.getByRole("form", { name: "Delete this account" });
  const remove = confirm.getByRole("button", { name: "Delete Op" });
  await expect(remove).toBeDisabled();
  await confirm.getByLabel("Type Op to confirm").fill("Opp");
  await expect(remove).toBeDisabled();
  await confirm.getByLabel("Type Op to confirm").fill("Op");
  await shot(page, "account-delete");
  await mouseClick(page, remove);

  // Nothing of it is left: the start page says they're in no workspace now.
  await expect(page.getByRole("heading", { name: "You're not in a workspace yet" })).toBeVisible();
  const listed = await asPerson(owner, "", "GET", "/v1/workspaces");
  expect(((await listed.json()) as { workspaces: unknown[] }).workspaces).toEqual([]);
});

test("an Admin sees neither the Plan nor Settings", async ({ page }) => {
  const owner = await seedPerson({ "Maple Court": booking });
  const admin = await seedPerson({ Own: booking });
  const invited = await asPerson(
    owner,
    owner.workspaces["Maple Court"]!,
    "POST",
    "/v1/invitations",
    {
      email: admin.email,
      role: "viewer",
    },
  );
  const { invitationId } = (await invited.json()) as { invitationId: string };
  await asPerson(admin, "", "POST", `/v1/invitations/${invitationId}/accept`);
  const accounts = await asPerson(owner, "", "GET", "/v1/accounts");
  const { accountId } = ((await accounts.json()) as { accounts: { accountId: string }[] })
    .accounts[0]!;
  const people = await asPerson(owner, "", "GET", `/v1/accounts/${accountId}/people`);
  const { userId } = (
    (await people.json()) as { people: { userId: string; email: string }[] }
  ).people.find((p) => p.email === admin.email)!;
  await asPerson(owner, "", "PATCH", `/v1/accounts/${accountId}/people/${userId}`, {
    accountRole: "admin",
  });

  await signIn(page, admin);
  await page.goto(`/a/${accountId}`);
  const nav = page.getByRole("navigation", { name: "Account" });
  await expect(nav.getByRole("link", { name: /^People/ })).toBeVisible();
  await expect(nav.getByRole("link", { name: /^Plan/ })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: /^Settings/ })).toHaveCount(0);
  await expect(switcher(page)).toBeVisible();
});
