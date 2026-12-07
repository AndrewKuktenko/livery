import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { apiUrl, asPerson, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { goTo, mouseClick, switchTo } from "./ui.ts";

/**
 * Plans (docs/adr/0054): the Account area's Plan page with this month's emails as a bar, the
 * notice at 80% on every Account page, and the plan's Workspace limit. The e2e API's
 * `POST /dev/plan` puts the Account on a small plan, as the operator's plan script would.
 * Driven with the mouse, as a person would.
 */

const booking = {
  template: "booking.confirmed",
  schema: {
    type: "object",
    properties: { firstName: { type: "string" }, reference: { type: "string" } },
  },
  sample: { firstName: "Ada", reference: "B-1" },
  slots: { subject: "Booking {{ reference }} is confirmed", body: "<p>Hi {{ firstName }}</p>" },
};

/** Where the screens go, for a person to look at (set LIVERY_E2E_SHOTS to keep them). */
const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test.use({ viewport: { width: 1280, height: 800 } });

async function accountOf(person: SeededPerson): Promise<string> {
  const response = await fetch(new URL("/v1/accounts", apiUrl), {
    headers: { cookie: person.cookie },
  });
  const { accounts } = (await response.json()) as { accounts: { accountId: string }[] };
  return accounts[0]!.accountId;
}

async function putOnPlan(
  accountId: string,
  monthlyAllowance: number,
  workspaces: number,
  limits: { templates?: number; editors?: number } = {},
) {
  const plan = {
    name: `e2e-${randomUUID().slice(0, 8)}`,
    monthlyAllowance,
    dailyCap: 100,
    workspaces,
    ...limits,
  };
  const response = await fetch(new URL("/dev/plan", apiUrl), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ accountId, plan }),
  });
  expect(response.status).toBe(200);
}

/** What an app does: `POST /v1/send` with its key. */
async function send(key: string, times: number): Promise<number[]> {
  const statuses: number[] = [];
  for (let i = 0; i < times; i++) {
    const response = await fetch(new URL("/v1/send", apiUrl), {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        email: "booking.confirmed",
        to: `guest-${String(i)}@example.test`,
        data: { firstName: "Ada", reference: "B-1042" },
      }),
    });
    statuses.push(response.status);
  }
  return statuses;
}

test("the Plan page shows this month's emails, the notice comes at 80%, and the plan's Workspaces are a limit", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const workspaceId = owner.workspaces.Acme!;
  await asPerson(owner, workspaceId, "PUT", "/v1/theme/senderName", { value: "Acme Bookings" });
  await asPerson(owner, workspaceId, "POST", "/v1/publish", {});
  const made = await asPerson(owner, workspaceId, "POST", "/v1/keys", {
    kind: "send",
    name: "App",
  });
  const key = ((await made.json()) as { key: string }).key;
  const accountId = await accountOf(owner);
  await putOnPlan(accountId, 10, 1);

  await signIn(page, owner);
  await switchTo(page, "Op", true);
  const area = page.getByRole("navigation", { name: "Account" });
  await mouseClick(page, area.getByRole("link", { name: "Plan" }));
  await expect(page.getByRole("heading", { name: "Plan", level: 1 })).toBeVisible();
  const meter = page.getByRole("meter", { name: "Emails sent this month" });
  await expect(meter).toHaveAttribute("aria-valuenow", "0");
  await expect(page.getByText("of 10 emails sent this month")).toBeVisible();
  await expect(page.getByText("1 of 1", { exact: true })).toBeVisible();
  await shot(page, "plan");

  // 8 of 10 is 80%: every Account page says so, and links to the plan.
  expect(await send(key, 8)).toEqual(Array.from({ length: 8 }, () => 200));
  await mouseClick(page, area.getByRole("link", { name: "Workspaces" }));
  const notice = page.getByRole("status").filter({ hasText: "80% of this month's emails" });
  await expect(notice).toBeVisible();
  await shot(page, "plan-notice-workspaces");
  await mouseClick(page, notice.getByRole("link", { name: "See your plan" }));
  await expect(meter).toHaveAttribute("aria-valuenow", "8");
  await expect(page.getByRole("status")).toContainText("You've used 80% of this month's emails");
  await shot(page, "plan-near");

  // At 10 the rest of the month's emails are refused.
  expect(await send(key, 3)).toEqual([200, 200, 429]);
  await mouseClick(page, area.getByRole("link", { name: "People" }));
  await mouseClick(page, area.getByRole("link", { name: "Plan" }));
  await expect(meter).toHaveAttribute("aria-valuenow", "10");
  await expect(page.getByRole("status")).toContainText("This month's 10 emails are used up");
  await shot(page, "plan-reached");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "plan-reached-narrow");
  await page.setViewportSize({ width: 1280, height: 800 });

  // The plan has 1 workspace, and Acme is it.
  await mouseClick(page, area.getByRole("link", { name: "Workspaces" }));
  await mouseClick(page, page.getByRole("button", { name: "New workspace" }));
  await page.getByLabel("Name", { exact: true }).fill("Maple Court");
  await mouseClick(page, page.getByRole("button", { name: "Create workspace" }));
  await expect(page.getByRole("alert")).toContainText("plan includes 1 workspace");
  await shot(page, "plan-workspace-limit");
});

test("a plan's emails and editors (docs/adr/0116): the Plan page counts them, and one more of either is refused with the plan's number", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const accountId = await accountOf(owner);
  await putOnPlan(accountId, 3000, 1, { templates: 1, editors: 1 });

  await signIn(page, owner);
  await page.waitForLoadState("networkidle");
  await mouseClick(page, page.getByRole("button", { name: "New email" }).first());
  const gallery = page.getByRole("dialog", { name: "New email" });
  await gallery.getByRole("textbox", { name: "Name" }).fill("Storm update");
  await page.waitForLoadState("networkidle");
  await mouseClick(page, gallery.getByRole("button", { name: "Create email" }));
  await expect(gallery.getByRole("alert")).toContainText(
    "This plan includes up to 1 email in each workspace, and this one has 1. Need more? Write to support@liverymail.com, or self-host Livery with no limits.",
  );
  await shot(page, "plan-email-limit");
  await mouseClick(page, gallery.getByRole("button", { name: "Cancel" }));

  await goTo(page, "People");
  await mouseClick(page, page.getByRole("button", { name: "Invite someone" }));
  const form = page.getByRole("form", { name: "Invite someone" });
  await form.getByLabel("Email address").fill(`lin-${randomUUID().slice(0, 8)}@example.test`);
  await form.getByLabel("Role", { exact: true }).selectOption({ label: "Editor" });
  await mouseClick(page, form.getByRole("button", { name: "Send invitation" }));
  await expect(form.getByRole("alert")).toContainText("plan includes 1 editor, and it has 1");
  await shot(page, "plan-editor-limit");

  await switchTo(page, "Op", true);
  const area = page.getByRole("navigation", { name: "Account" });
  await mouseClick(page, area.getByRole("link", { name: "Plan" }));
  const facts = page.getByRole("definition");
  await expect(facts.filter({ hasText: "Up to 1 in each workspace" })).toBeVisible();
  await expect(facts.filter({ hasText: /^Up to 1$/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Livery is free and open source" })).toContainText(
    "Write to us",
  );
  await shot(page, "plan-limits");
});

test("`/plan`, where the site's plan buttons lead: a visitor signs up first, and someone signed in lands on their Account's Plan page", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const accountId = await accountOf(owner);

  await page.goto("/plan");
  await expect(page).toHaveURL(/\/sign-up\?redirect=%2Fplan$/);
  await expect(page.getByRole("heading", { name: "Sign up for Livery" })).toBeVisible();

  // Signing up there opens the new Account's Plan page, not its first Workspace.
  await page.getByLabel("Your name or your business's name", { exact: true }).fill("Maple Court");
  await page.getByLabel("Email").fill(`visitor-${randomUUID().slice(0, 8)}@example.test`);
  await page.getByLabel("Password", { exact: true }).fill("correct horse battery staple");
  await mouseClick(page, page.getByRole("button", { name: "Sign up" }));
  await expect(page).toHaveURL(/\/a\/[^/]+\/plan$/);
  await expect(page.getByRole("heading", { name: "Plan", level: 1 })).toBeVisible();
  await shot(page, "plan-after-sign-up");

  await page.context().clearCookies();
  await signIn(page, owner);
  await page.goto("/plan");
  await expect(page).toHaveURL(new RegExp(`/a/${accountId}/plan$`));
  await expect(page.getByRole("heading", { name: "Plan", level: 1 })).toBeVisible();
});
