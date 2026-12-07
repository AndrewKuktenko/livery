import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { asPerson, linkIn, mailTo, seedPerson, signIn } from "./seed.ts";
import { goTo, mouseClick, switcher } from "./ui.ts";

/**
 * An invitation email's link proves the address and joins in one step (docs/adr/0075): no Sign
 * in page, no second email. Driven with the mouse, as a person would.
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

test("a new person opens the invitation, says their name and is in, with no sign-in page and no second email", async ({
  page,
  browser,
}) => {
  const owner = await seedPerson({ "Maple Court": booking });
  const invitee = `nia-${randomUUID().slice(0, 8)}@example.test`;
  await signIn(page, owner);
  await goTo(page, "People");
  await mouseClick(page, page.getByRole("button", { name: "Invite someone" }));
  const form = page.getByRole("form", { name: "Invite someone" });
  await form.getByLabel("Email address").fill(invitee);
  await form.getByLabel("Role", { exact: true }).selectOption({ label: "Editor" });
  await mouseClick(page, form.getByRole("button", { name: "Send invitation" }));
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText(
    `Invited ${invitee} as an Editor`,
  );

  // Their own browser, signed out: the link's page says who invited them to what.
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const theirs = await context.newPage();
  await theirs.goto(await linkIn(invitee, "Join Maple Court"));
  await expect(theirs.getByRole("heading", { name: "Join Maple Court" })).toBeVisible();
  await expect(theirs.getByRole("main")).toContainText(
    `Op (${owner.email}) invited you to Maple Court as an Editor.`,
  );
  await expect(theirs.getByText("Role", { exact: true })).toHaveCount(0);
  // Joining makes them a sign-in, so this page says what that agrees to, as Sign up does.
  await expect(
    theirs.getByText(
      "By joining you agree to Livery's Terms of service and have read the Privacy policy.",
    ),
  ).toBeVisible();
  await shot(theirs, "invite-new-person");
  await theirs.setViewportSize({ width: 390, height: 844 });
  await shot(theirs, "invite-new-person-390");

  const join = theirs.getByRole("button", { name: "Join Maple Court" });
  // Until they say their name, the button itself says what it waits for.
  await expect(theirs.getByRole("button", { name: "Type your name to join" })).toBeDisabled();
  await theirs.getByLabel("Your name").fill("Nia Patel");
  await mouseClick(theirs, join);

  // In Maple Court at once. Their own Account is empty: the switcher offers to make a workspace
  // of their own and lists no Account.
  await theirs.setViewportSize({ width: 1280, height: 800 });
  await expect(theirs.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(switcher(theirs)).toHaveAccessibleName("Workspace: Maple Court. Switch");
  await mouseClick(theirs, switcher(theirs));
  const menu = theirs.getByRole("menu", { name: "Switch" });
  await expect(menu.getByRole("menuitem", { name: "Make your own workspace" })).toBeVisible();
  await expect(menu.getByText("Account", { exact: true })).toHaveCount(0);
  await shot(theirs, "invite-joined-switcher");
  // The invitation was the only email.
  expect((await mailTo(invitee)).map((m) => m.subject)).toEqual(["Join Maple Court on Livery"]);

  // The link is used: opening it again says so, and opens the workspace.
  await theirs.keyboard.press("Escape");
  await theirs.goto(await linkIn(invitee, "Join Maple Court"));
  await expect(theirs.getByRole("heading", { name: "You've joined Maple Court" })).toBeVisible();
  await mouseClick(theirs, theirs.getByRole("button", { name: "Open Maple Court" }));
  await expect(switcher(theirs)).toHaveAccessibleName("Workspace: Maple Court. Switch");
  await context.close();
});

test("someone who already uses Livery joins from the link while signed in as someone else", async ({
  page,
}) => {
  const owner = await seedPerson({ "Maple Court": booking });
  const existing = await seedPerson({ "Harbor House": booking });
  const other = await seedPerson({ Elsewhere: booking });
  await asPerson(owner, owner.workspaces["Maple Court"]!, "POST", "/v1/invitations", {
    email: existing.email,
    role: "manager",
  });

  await signIn(page, other);
  await page.goto(await linkIn(existing.email, "Join Maple Court"));
  await expect(page.getByRole("heading", { name: "Join Maple Court" })).toBeVisible();
  const main = page.getByRole("main");
  await expect(main).toContainText(`invited you to Maple Court as a Manager.`);
  await expect(main).toContainText(
    `You're signed in as ${other.email}. This invitation is for ${existing.email}: joining signs you in as them instead.`,
  );
  await shot(page, "invite-signed-in-as-someone-else");

  await mouseClick(page, page.getByRole("button", { name: "Join Maple Court" }));
  await expect(switcher(page)).toHaveAccessibleName("Workspace: Maple Court. Switch");
  // Signed in as them now, with their own workspace beside it.
  await mouseClick(page, switcher(page));
  const menu = page.getByRole("menu", { name: "Switch" });
  await expect(menu.getByRole("menuitemradio", { name: /^Harbor House/ })).toBeVisible();
  await expect(menu.getByRole("menuitemradio", { name: /^Elsewhere/ })).toHaveCount(0);
});

test("a cancelled invitation's link says so, and who to ask", async ({ page }) => {
  const owner = await seedPerson({ "Maple Court": booking });
  const invitee = `late-${randomUUID().slice(0, 8)}@example.test`;
  const invited = await asPerson(
    owner,
    owner.workspaces["Maple Court"]!,
    "POST",
    "/v1/invitations",
    {
      email: invitee,
      role: "viewer",
    },
  );
  const { invitationId } = (await invited.json()) as { invitationId: string };
  await asPerson(
    owner,
    owner.workspaces["Maple Court"]!,
    "DELETE",
    `/v1/invitations/${invitationId}`,
  );

  await page.goto(await linkIn(invitee, "Join Maple Court"));

  await expect(page.getByRole("heading", { name: "This invitation was cancelled" })).toBeVisible();
  await expect(page.getByRole("main")).toContainText(
    `It was for Maple Court. Ask Op (${owner.email}) to invite you again.`,
  );
  await expect(page.getByRole("button", { name: /^Join/ })).toHaveCount(0);
});
