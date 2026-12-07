import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { asPerson, joinAs, mailTo, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { mouseClick } from "./ui.ts";

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

/** Where this ticket's screenshots go, when `LIVERY_E2E_SHOTS` names a folder. */
const SHOTS = process.env.LIVERY_E2E_SHOTS;
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled" });
}

/** An Editor of `owner`'s Acme changes the booking email and asks a Manager to publish it. */
async function editorAsks(owner: SeededPerson, editor: { cookie: string }, subject: string) {
  const as = { ...owner, cookie: editor.cookie };
  const acme = owner.workspaces.Acme!;
  const put = await asPerson(
    as,
    acme,
    "PUT",
    "/v1/templates/booking.confirmed/slots/subject/en-US",
    {
      value: subject,
    },
  );
  expect(put.ok).toBe(true);
  const asked = await asPerson(as, acme, "POST", "/v1/publish-requests", {
    only: { templates: ["booking.confirmed"] },
  });
  expect(asked.status, await asked.clone().text()).toBe(201);
}

const asked = async (address: string) =>
  (await mailTo(address)).filter((mail) => mail.subject.includes("asked you to publish"));

async function openNotifications(page: Page, menuShot?: string): Promise<void> {
  const nav = page.getByRole("navigation", { name: "Main" });
  const item = page.getByRole("menuitem", { name: /Notifications/ });
  // The sidebar settles as the Workspace loads: a click aimed while it moves misses "You", so
  // the menu is opened until it shows.
  await expect(async () => {
    if (!(await item.isVisible())) await mouseClick(page, nav.getByRole("button", { name: "You" }));
    await expect(item).toBeVisible({ timeout: 1000 });
  }).toPass();
  if (menuShot) await shot(page, menuShot);
  const heading = page.getByRole("heading", { name: "Notifications", level: 1 });
  await expect(async () => {
    if (await item.isVisible()) await mouseClick(page, item);
    await expect(heading).toBeVisible({ timeout: 1000 });
  }).toPass();
}

test("a Manager turns requests to publish off from their menu, gets none, turns them on and follows the email's button", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const acme = owner.workspaces.Acme!;
  expect((await asPerson(owner, acme, "POST", "/v1/publish", {})).status).toBe(201);
  const editor = await joinAs(owner, "Acme", "editor");

  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, owner);
  await openNotifications(page, "you-menu-1280");
  const emails = page.getByRole("list", { name: "Notification emails" });
  const requests = emails.getByRole("switch", { name: "Requests to publish" });
  for (const kind of [
    "Requests to publish",
    "Your changes go live",
    "Updates to common emails",
    "Plan usage",
  ]) {
    await expect(emails.getByRole("switch", { name: kind })).toBeChecked();
  }
  await shot(page, "notifications-1280");

  // Off, with the mouse (once the choices have loaded): it stays off, and the editor's request
  // sends nothing.
  await expect(requests).toBeEnabled();
  await mouseClick(page, requests);
  await expect(requests).not.toBeChecked();
  await page.reload();
  await expect(requests).not.toBeChecked();
  await editorAsks(owner, editor, "Your booking is confirmed");
  expect(await asked(owner.email)).toEqual([]);

  // On again: the next request arrives at once, with a button to the email. The switch shows
  // on before its save lands, so the request waits for the save.
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/v1/notification-settings") &&
      response.request().method() === "PATCH",
  );
  await mouseClick(page, requests);
  await expect(requests).toBeChecked();
  expect((await saved).ok()).toBe(true);
  await editorAsks(owner, editor, "See you soon");
  await expect.poll(async () => (await asked(owner.email)).length).toBe(1);
  const [mail] = await asked(owner.email);
  expect(mail!.subject).toBe(`${editor.email} asked you to publish Booking confirmed`);
  const button = /Review: (\S+)/.exec(mail!.text)?.[1];
  expect(button).toBeDefined();
  await page.goto(button!);
  await expect(page).toHaveURL(new RegExp(`/w/${acme}/templates/booking\\.confirmed`));
  if (SHOTS) {
    // The email itself, as an inbox shows its HTML.
    const html = (mail as unknown as { html: string }).html;
    const inbox = await page.context().newPage();
    await inbox.setViewportSize({ width: 640, height: 600 });
    await inbox.setContent(html);
    await shot(inbox, "notification-email");
    await inbox.close();
  }

  // The email's "Turn these emails off" opens this page in the Workspace.
  const settings = /Turn these emails off in Livery: (\S+)/.exec(mail!.text)?.[1];
  await page.goto(settings!);
  await expect(page).toHaveURL(new RegExp(`/w/${acme}/notifications`));
  await expect(requests).toBeChecked();
});

test("the Notifications page fits a phone's width", async ({ page }) => {
  const owner = await seedPerson({ Acme: booking });
  await signIn(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await mouseClick(page, page.getByRole("button", { name: "Menu" }));
  await openNotifications(page);
  const plan = page.getByRole("switch", { name: "Plan usage" });
  await expect(plan).toBeEnabled();
  await mouseClick(page, plan);
  await expect(plan).not.toBeChecked();
  await page.reload();
  await expect(plan).not.toBeChecked();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
  await shot(page, "notifications-phone");
});
