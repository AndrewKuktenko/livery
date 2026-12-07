import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { asPerson, linkIn, seedPerson, signIn } from "./seed.ts";
import { goTo, mouseClick } from "./ui.ts";

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

async function openPeople(page: Page): Promise<void> {
  await goTo(page, "People");
  await expect(page.getByRole("heading", { name: "People", level: 1 })).toBeVisible();
}

test("the Account's Owner invites someone, who joins from the email in one step", async ({
  page,
  browser,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const invitee = `lin-${randomUUID().slice(0, 8)}@example.test`;
  await signIn(page, owner);
  await openPeople(page);
  const members = page.getByRole("list", { name: "People" });
  await expect(members.getByRole("listitem").filter({ hasText: owner.email })).toContainText(
    "Account owner",
  );

  // The same invite form as the Account's People, for this Workspace alone.
  await mouseClick(page, page.getByRole("button", { name: "Invite someone" }));
  const form = page.getByRole("form", { name: "Invite someone" });
  await expect(form.getByLabel("Workspace")).toHaveCount(0);
  await form.getByLabel("Email address").fill(invitee);
  await form.getByLabel("Role", { exact: true }).selectOption({ label: "Editor" });
  await mouseClick(page, form.getByRole("button", { name: "Send invitation" }));
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText(
    `Invited ${invitee} as an Editor`,
  );
  const pending = page.getByRole("list", { name: "Invited, not joined yet" });
  await expect(pending.getByRole("listitem").filter({ hasText: invitee })).toContainText("Editor");

  // The invitee opens the email's link in their own browser, says their name and joins.
  const theirs = await (await browser.newContext()).newPage();
  await theirs.goto(await linkIn(invitee, "Join Acme"));
  await expect(theirs.getByRole("heading", { name: "Join Acme" })).toBeVisible();
  await theirs.getByLabel("Your name").fill("Lin");
  await mouseClick(theirs, theirs.getByRole("button", { name: "Join Acme" }));
  await expect(theirs.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(theirs.getByRole("banner")).toContainText("Acme");

  // The Owner sees them join, makes them a Manager, then removes them.
  await page.reload();
  const row = members.getByRole("listitem").filter({ hasText: invitee });
  await expect(row).toBeVisible();
  await expect(pending.getByRole("listitem")).toHaveCount(0);
  await row.getByLabel(`Role of ${invitee}`).selectOption({ label: "Manager" });
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText(
    "Lin is now a Manager",
  );
  await page.reload();
  await expect(row.getByLabel(`Role of ${invitee}`)).toHaveValue("manager");

  await row.getByRole("button", { name: `Remove ${invitee}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(row).toBeHidden();
});

test("the Account's Owner cancels a pending invitation; Editors see the people but can't invite", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const workspace = owner.workspaces.Acme!;
  const invitee = `late-${randomUUID().slice(0, 8)}@example.test`;
  await asPerson(owner, workspace, "POST", "/v1/invitations", { email: invitee, role: "manager" });
  await signIn(page, owner);
  await openPeople(page);

  const pending = page.getByRole("list", { name: "Invited, not joined yet" });
  await pending.getByRole("button", { name: `Cancel the invitation to ${invitee}` }).click();
  await expect(pending.getByRole("listitem").filter({ hasText: invitee })).toBeHidden();

  // An Editor joins through the API, then looks.
  const editor = await seedPerson({});
  const invited = await asPerson(owner, workspace, "POST", "/v1/invitations", {
    email: editor.email,
    role: "editor",
  });
  const { invitationId } = (await invited.json()) as { invitationId: string };
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Livery" })).toBeVisible();
  await page.getByLabel("Email").fill(editor.email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText(editor.email);
  await page.goto(await linkIn(editor.email, "Sign in to Livery"));
  // A link without its secret (sent before links had one) still joins a signed-in invitee.
  await page.goto(`/invitations/${invitationId}`);
  await mouseClick(page, page.getByRole("button", { name: "Join Acme" }));
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await openPeople(page);

  await expect(page.getByRole("list", { name: "People" })).toContainText(owner.email);
  await expect(page.getByRole("button", { name: "Invite someone" })).toBeHidden();
  await expect(page.getByRole("list", { name: "Invited, not joined yet" })).toBeHidden();
  await expect(page.getByLabel(`Role of ${owner.email}`)).toBeHidden();
});
