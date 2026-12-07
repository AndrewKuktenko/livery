import { expect, test, type Locator, type Page } from "@playwright/test";
import { WORKSPACE_HEADER } from "@livery/contract";
import { apiUrl, asPerson, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { mouseClick } from "./ui.ts";

/**
 * Taking a common email back (docs/adr/0085): unticking workspaces under "Goes to", or deleting
 * it, asks first what happens to the copies that are live there. They keep them, unless the Admin
 * ticks "Remove it from them too", which removes it where a workspace uses it unchanged; a
 * workspace's own version always stays. Driven with the mouse.
 */

const welcome = {
  template: "welcome",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Welcome" },
};

/** Where the screens go, for a person to look at (set LIVERY_E2E_SHOTS to keep them). */
const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  await page.screenshot({ path: `${SHOTS}/${name}-1280.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/${name}-390.png` });
  await page.setViewportSize({ width: 1280, height: 860 });
}

test.use({ viewport: { width: 1280, height: 860 } });

interface Seeded {
  owner: SeededPerson;
  accountId: string;
  id: string;
  key: string;
  maple: string;
  harbor: string;
}

/**
 * A common Booking confirmed, live in Maple Court and Harbor Lodge; Harbor Lodge has made its own
 * version of it.
 */
async function liveInBoth(): Promise<Seeded> {
  const owner = await seedPerson({ "Maple Court": welcome, "Harbor Lodge": welcome });
  const listed = await asPerson(owner, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  const accountId = accounts[0]!.accountId;
  const base = `/v1/accounts/${accountId}/common-templates`;
  const made = await asPerson(owner, "", "POST", base, {
    name: "Booking confirmed",
    starter: "welcome",
  });
  const { id, key } = (await made.json()) as { id: string; key: string };
  await asPerson(owner, "", "POST", `${base}/${id}/publish`);
  const maple = owner.workspaces["Maple Court"]!;
  const harbor = owner.workspaces["Harbor Lodge"]!;
  await expect.poll(() => has(owner, maple, key)).toBe(true);
  await expect.poll(() => has(owner, harbor, key)).toBe(true);
  const changed = await asPerson(owner, harbor, "PUT", `/v1/templates/${key}/slots/subject/en-US`, {
    value: "Harbor Lodge: you're booked",
  });
  expect(changed.status).toBe(200);
  return { owner, accountId, id, key, maple, harbor };
}

/** Whether the workspace has the email. */
async function has(owner: SeededPerson, workspaceId: string, key: string): Promise<boolean> {
  const found = await fetch(new URL(`/v1/templates/${key}`, apiUrl), {
    headers: { cookie: owner.cookie, origin: apiUrl, [WORKSPACE_HEADER]: workspaceId },
  });
  return found.status === 200;
}

async function openCommon(page: Page, seeded: Seeded): Promise<void> {
  await signIn(page, seeded.owner);
  await page.goto(`/a/${seeded.accountId}/emails/${seeded.id}`);
  await expect(page.getByRole("heading", { name: "Booking confirmed", level: 1 })).toBeVisible();
  await expect(page.getByText("1 has its own version")).toBeVisible();
}

function box(dialog: Locator, name: string): Locator {
  return dialog.getByRole("checkbox", { name });
}

test("unticking workspaces asks about their copies; Remove it from them too spares an own version", async ({
  page,
}) => {
  // Two workspaces seeded, a publish fanned out, and screenshots at two widths.
  test.slow();
  const seeded = await liveInBoth();
  await openCommon(page, seeded);

  await mouseClick(page, page.getByRole("button", { name: "Change" }));
  const who = page.getByRole("dialog", { name: "Who gets this email" });
  await mouseClick(page, who.getByRole("radio", { name: "Only the workspaces you choose" }));
  // It's live in both: they start ticked, so nothing is taken off by accident.
  await expect(box(who, "Maple Court")).toBeChecked();
  await expect(box(who, "Harbor Lodge")).toBeChecked();
  await mouseClick(page, box(who, "Maple Court"));
  await mouseClick(page, box(who, "Harbor Lodge"));
  await mouseClick(page, who.getByRole("button", { name: "Save" }));

  // Asked first: nothing is saved yet.
  const confirm = page.getByRole("dialog", { name: "Take it off 2 workspaces?" });
  await expect(confirm).toContainText("2 workspaces will keep their copy");
  await shot(page, "b-goes-to-confirm-keep");
  expect(await has(seeded.owner, seeded.maple, seeded.key)).toBe(true);
  const remove = confirm.getByRole("checkbox", { name: "Remove it from them too" });
  await expect(remove).not.toBeChecked();
  await mouseClick(page, remove);
  await expect(confirm).toContainText("1 workspace will keep its copy");
  await expect(confirm).toContainText("Harbor Lodge made its own version, which always stays");
  await shot(page, "b-goes-to-confirm-remove");
  await mouseClick(page, confirm.getByRole("button", { name: "Take it off" }));
  await expect(confirm).toBeHidden();
  await expect(page.getByText("No workspaces yet")).toBeVisible();

  // Maple Court used it unchanged: gone. Harbor Lodge's own version is its own email now.
  await expect.poll(() => has(seeded.owner, seeded.maple, seeded.key)).toBe(false);
  expect(await has(seeded.owner, seeded.harbor, seeded.key)).toBe(true);
  await page.goto(`/w/${seeded.maple}`);
  await expect(page.getByRole("heading", { name: "Emails", level: 1 })).toBeVisible();
  await expect(page.getByRole("main").getByText("Booking confirmed")).toHaveCount(0);
  await page.goto(`/w/${seeded.harbor}`);
  await expect(
    page.getByRole("main").getByRole("link", { name: /Booking confirmed/ }),
  ).toBeVisible();
  await expect(page.getByRole("main").getByText("Your version")).toHaveCount(0);
});

test("deleting a live common email says how many workspaces keep their copy, and they do", async ({
  page,
}) => {
  // Two workspaces seeded, a publish fanned out, and screenshots at two widths.
  test.slow();
  const seeded = await liveInBoth();
  await openCommon(page, seeded);

  await mouseClick(page, page.getByRole("button", { name: "More for this email" }));
  await mouseClick(page, page.getByRole("menuitem", { name: "Delete common email" }));
  const confirm = page.getByRole("dialog", { name: "Delete Booking confirmed?" });
  await expect(confirm).toContainText("2 workspaces will keep their copy");
  await expect(
    confirm.getByRole("checkbox", { name: "Remove it from them too" }),
  ).not.toBeChecked();
  await shot(page, "b-delete-common-confirm");
  await mouseClick(page, confirm.getByRole("button", { name: "Delete" }));
  await expect(page.getByRole("heading", { name: "Common emails", level: 1 })).toBeVisible();

  expect(await has(seeded.owner, seeded.maple, seeded.key)).toBe(true);
  expect(await has(seeded.owner, seeded.harbor, seeded.key)).toBe(true);
});

test("a new common email starts with no workspace ticked under Only the workspaces you choose", async ({
  page,
}) => {
  const owner = await seedPerson({ "Maple Court": welcome, "Harbor Lodge": welcome });
  const listed = await asPerson(owner, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  const accountId = accounts[0]!.accountId;
  const made = await asPerson(owner, "", "POST", `/v1/accounts/${accountId}/common-templates`, {
    name: "Booking confirmed",
    starter: "welcome",
  });
  const { id } = (await made.json()) as { id: string };
  await signIn(page, owner);
  await page.goto(`/a/${accountId}/emails/${id}`);

  await mouseClick(page, page.getByRole("button", { name: "Change" }));
  const who = page.getByRole("dialog", { name: "Who gets this email" });
  await mouseClick(page, who.getByRole("radio", { name: "Only the workspaces you choose" }));
  await expect(box(who, "Maple Court")).not.toBeChecked();
  await expect(box(who, "Harbor Lodge")).not.toBeChecked();
  await mouseClick(page, box(who, "Maple Court"));
  // Nothing is live anywhere: Save needs no second question.
  await mouseClick(page, who.getByRole("button", { name: "Save" }));
  await expect(who).toBeHidden();
  await expect(page.getByText("1 workspace", { exact: true })).toBeVisible();
});
