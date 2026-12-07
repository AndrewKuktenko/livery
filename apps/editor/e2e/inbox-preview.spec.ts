import { expect, test, type Locator, type Page } from "@playwright/test";
import { seedStayline } from "../../reference-app/src/workspace.ts";
import { apiUrl, seedPerson, signIn } from "./seed.ts";
import { makeItOurs } from "./ui.ts";

/**
 * The preview's Inbox view (spec #50, "Inbox preview"), driven with the mouse: the email as a row
 * in a phone's inbox list, the opened email in dark mode, and what phones cut.
 */

test.use({ viewport: { width: 1280, height: 900 } });

async function openStayline(page: Page, template: string): Promise<void> {
  const person = await seedPerson({});
  const livery = { baseUrl: apiUrl, fetch: globalThis.fetch };
  const { workspaces } = await seedStayline({ ...livery, operator: person });
  const { workspaceId } = workspaces["metro-suites"];
  await signIn(page, person);
  await page.goto(`/w/${workspaceId}/templates/${template}`);
  await expect(page.getByRole("textbox", { name: "Subject" })).toHaveText(/Booking/);
  await page.waitForLoadState("networkidle");
}

/** A click with the mouse in the middle of `target`, as a person makes it. */
async function click(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** The designer on its Inbox view, in the canvas's place. */
async function openInbox(page: Page): Promise<Locator> {
  const designer = page.getByRole("region", { name: "Email designer" });
  const inbox = designer
    .getByRole("group", { name: "Preview width" })
    .getByRole("button", { name: "Inbox", exact: true });
  await click(page, inbox);
  await expect(inbox).toHaveAttribute("aria-pressed", "true");
  return designer;
}

test("Booking confirmed on Inbox: the sender, subject and first words in the inbox's list, the opened email in dark mode, and no preview text said in plain words", async ({
  page,
}) => {
  await openStayline(page, "booking_confirmed");
  const dialog = await openInbox(page);

  const row = dialog.getByRole("article", { name: "This email in the inbox" });
  await expect(row).toContainText("Metro Suites");
  await expect(row).toContainText("Booking SI-1001 is confirmed");
  // No preview text: the inbox runs on with the email's first words.
  await expect(row).toContainText("Hi Ada, we look forward to seeing you");
  await expect(dialog.getByRole("list", { name: "What inboxes show" })).toContainText(
    "This email has no preview text, so inboxes show its first words instead.",
  );
  await expect(
    dialog.frameLocator('iframe[title="The opened email, in dark mode"]').locator("body"),
  ).toContainText("Hi Ada, we look forward to seeing you");
  // The desktop and phone views are gone while the inbox shows.
  await expect(dialog.locator('iframe[title="Email preview"]')).toHaveCount(0);
});

test("a subject longer than phones show is cut in the inbox's list, with a warning that says where", async ({
  page,
}) => {
  await openStayline(page, "booking_confirmed");
  const subject = page.getByRole("textbox", { name: "Subject" });
  await click(page, subject);
  await page.keyboard.press("End");
  await page.keyboard.type(" for your stay at the Seaside Inn");
  await expect(subject).toContainText("for your stay at the Seaside Inn");
  await makeItOurs(page);
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();

  const dialog = await openInbox(page);

  const row = dialog.getByRole("article", { name: "This email in the inbox" });
  await expect(row).toContainText(/Booking SI-1001 is confirmed for your st…/);
  await expect(dialog.getByRole("list", { name: "What inboxes show" })).toContainText(
    /Phones show about 40 characters of a subject, so this one reads "Booking SI-1001 is confirmed for your st…"/,
  );
});

test("one Desktop / Mobile / Inbox switch: Inbox in the designer's toolbar shows the inbox in the canvas's place, with no second preview, and back", async ({
  page,
}) => {
  await openStayline(page, "booking_confirmed");
  const designer = page.getByRole("region", { name: "Email designer" });
  const toolbar = designer.getByRole("group", { name: "Preview width" });
  await click(page, toolbar.getByRole("button", { name: "Inbox", exact: true }));
  await expect(toolbar.getByRole("button", { name: "Inbox", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // The canvas makes way for the inbox, with no second switch of its own.
  await expect(designer.getByRole("list", { name: "Email", exact: true })).toHaveCount(0);
  await expect(designer.getByRole("article", { name: "This email in the inbox" })).toContainText(
    "Booking SI-1001 is confirmed",
  );
  await expect(designer.getByRole("group", { name: "Show the email" })).toHaveCount(0);

  // No second preview with the same switch: Mobile is the canvas again, at a phone's width.
  await expect(designer.getByRole("button", { name: /Preview the sent email/ })).toHaveCount(0);
  await click(page, toolbar.getByRole("button", { name: "Mobile", exact: true }));
  await expect(toolbar.getByRole("button", { name: "Mobile", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(designer.getByRole("list", { name: "Email", exact: true })).toBeVisible();
});
