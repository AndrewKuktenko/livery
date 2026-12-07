import { expect, test, type Page } from "@playwright/test";
import {
  asPerson,
  joinAs,
  openEmailPublish,
  publishButton,
  seedPerson,
  signIn,
  type SeededPerson,
} from "./seed.ts";
import {
  goTo,
  mouseClick,
  openFromHeader,
  openTemplateNamed,
  pageState,
  seeWhatChanged,
} from "./ui.ts";

/**
 * The Brand's, the details' and a Manager's Approve reviews follow an email's Publish review: no
 * list of changes the first time something goes live, one line with "See what changed" after
 * that, checks only where they apply, and words that never say a publish sends anything. A new
 * Blank email's starting words hold its publish back until they're replaced. Driven with the
 * mouse, as people do.
 */

test.use({ viewport: { width: 1280, height: 860 } });

const SHOTS = process.env.LIVERY_E2E_SHOTS;

/** A screenshot at 1280 and at 390, when the run keeps them. */
async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  await page.screenshot({ path: `${SHOTS}/${name}-1280.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/${name}-390.png` });
  await page.setViewportSize({ width: 1280, height: 860 });
}

/** Opens the Brand's Publish with the mouse, once its row has settled ("Not live yet · Publish"). */
async function openBrandPublish(page: Page): Promise<void> {
  await expect(page.getByRole("main")).toContainText("Not live yet ·");
  await expect(publishButton(page)).toBeEnabled();
  // Back up from the field just typed in, to the Publish at the top of the page.
  await publishButton(page).scrollIntoViewIfNeeded();
  await openFromHeader(
    page,
    publishButton(page),
    page.getByRole("dialog", { name: "Publish Brand?" }),
  );
}

const welcome = {
  template: "welcome",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Welcome aboard", body: "<p>Hi {{ firstName }}</p>" },
};

/** A new email made from the Blank Starter, as New email makes it. */
async function blankEmail(owner: SeededPerson, key: string, name: string): Promise<void> {
  await asPerson(owner, owner.workspaces.Acme!, "PUT", `/v1/templates/${key}`, {
    schema: { type: "object", properties: {} },
    sample: {},
    source: "editor",
    starter: "blank",
    name,
  });
}

test("a new Blank email's starting words must be replaced before it publishes, and its preview text starts empty", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  const workspaceId = owner.workspaces.Acme!;
  await blankEmail(owner, "spring.news", "Spring news");
  await signIn(page, owner);
  await openTemplateNamed(page, "spring.news");

  // The preview text holds nothing: the line that said what to write is its placeholder.
  const preview = page.getByLabel("Preview text", { exact: true });
  await expect(preview).toHaveText("");
  await expect(
    page
      .getByRole("main")
      .locator('[data-placeholder="Write the line inboxes show after the subject"]'),
  ).toBeVisible();
  // Nothing of it is live: the header says so, in place of a count of "changes".
  await expect(pageState(page)).toHaveText("Not published yet");

  const dialog = await openEmailPublish(page, "Spring news");
  const fix = dialog.getByRole("group", { name: "Fix before publishing" });
  await expect(fix).toContainText('The subject is still "A message from us"');
  await expect(fix).toContainText('A block still says "Write your message here."');
  await expect(dialog).toContainText("Fix 2 problems to publish");
  await expect(dialog.getByRole("button", { name: "Publish Spring news" })).toBeDisabled();
  // A publish puts a version live; it sends nothing, and the review says so.
  await expect(dialog).toContainText(
    "From now on, this version is what's sent. Publishing doesn't send it to anyone.",
  );
  await shoot(page, "c-blank-starter-fix-first");

  // Each line opens where to fix it.
  await mouseClick(page, fix.getByRole("link", { name: /The subject is still/ }));
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel("Subject", { exact: true })).toBeFocused();

  // Their own words: it publishes.
  await page.getByLabel("Subject", { exact: true }).fill("What's new this spring");
  await asPerson(owner, workspaceId, "PUT", "/v1/templates/spring.news/slots/el_text.text/en-US", {
    value: "<p>Our terrace opens in April.</p>",
  });
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  const again = await openEmailPublish(page, "Spring news");
  await expect(again.getByRole("group", { name: "Fix before publishing" })).toBeHidden();
  // The checks settle first: the button moves down as they arrive.
  await expect(again.getByRole("region", { name: "Ready to send?" })).toContainText("1 suggestion");
  await mouseClick(page, again.getByRole("button", { name: "Publish Spring news" }));
  await expect(page.getByRole("status").filter({ hasText: "Spring news is live" })).toBeVisible();
});

test("the Brand's first publish says it goes live, with no list and no checks; after that, one line and See what changed", async ({
  page,
}) => {
  // Two publishes and their reviews: longer than most.
  test.slow();
  const owner = await seedPerson({ Acme: welcome });
  const workspaceId = owner.workspaces.Acme!;
  await signIn(page, owner);
  await goTo(page, "Theme");
  const header = page.getByRole("banner");
  await page.getByLabel("Sender name", { exact: true }).fill("Acme Front Desk");
  await expect(header.getByText("Saved", { exact: true })).toBeVisible();

  await openBrandPublish(page);
  const dialog = page.getByRole("dialog", { name: "Publish Brand?" });
  await expect(dialog.getByRole("region", { name: "What goes live" })).toHaveText(
    "Your Brand (sender) goes live for the first time.",
  );
  // No email is live: nothing says recipients get anything, and there are no checks to show.
  await expect(dialog.getByRole("region", { name: "Emails this changes" })).toHaveText(
    "No email is live yet. Your emails use your Brand once you publish one.",
  );
  await expect(dialog).not.toContainText(/recipients|within a minute/i);
  await expect(dialog.getByRole("region", { name: "Ready to send?" })).toHaveCount(0);
  await expect(dialog.getByRole("list", { name: "Changed" })).toHaveCount(0);
  await shoot(page, "c-brand-first-publish");
  await mouseClick(page, dialog.getByRole("button", { name: "Publish Brand" }));
  await expect(page.getByRole("status").filter({ hasText: "Brand is live" })).toBeVisible();

  // An email goes live, then the Brand changes again: one line, the list behind it.
  await asPerson(owner, workspaceId, "POST", "/v1/publish", { only: { templates: ["welcome"] } });
  await page.reload();
  await page.getByLabel("Sender name", { exact: true }).fill("Acme Concierge");
  await expect(header.getByText("Saved", { exact: true })).toBeVisible();
  await openBrandPublish(page);
  await expect(dialog).toContainText(
    "From now on, your live emails are sent with it. Publishing doesn't send anything to anyone.",
  );
  const goes = dialog.getByRole("region", { name: "What goes live" });
  await expect(goes).toContainText("Brand: sender");
  await expect(dialog.getByRole("list", { name: "Changed" })).toHaveCount(0);
  await seeWhatChanged(dialog);
  // The field by the name the form gives it, its value in the page's own type.
  const changed = dialog.getByRole("list", { name: "Changed" });
  await expect(changed).toContainText("Brand: Sender name");
  const value = changed.getByText("Acme Concierge", { exact: true });
  expect(await value.evaluate((node) => getComputedStyle(node).fontFamily)).not.toMatch(/mono/i);
  await shoot(page, "c-brand-later-publish");
});

test("a Manager's review shows the Editor's note, says a new email goes live for the first time, and names the Brand going with it", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  const workspaceId = owner.workspaces.Acme!;
  const editor = await joinAs(owner, "Acme", "editor");
  await asPerson(editor as unknown as SeededPerson, workspaceId, "PUT", "/v1/theme/senderName", {
    value: "Acme Front Desk",
  });
  await asPerson(editor as unknown as SeededPerson, workspaceId, "POST", "/v1/publish-requests", {
    note: "For Monday's arrivals",
    only: { templates: ["welcome"] },
  });
  await signIn(page, owner);
  await mouseClick(
    page,
    page.getByRole("region", { name: /Waiting for you/ }).getByRole("link", { name: "Review" }),
  );
  const request = page.getByRole("region", { name: "Request to publish Welcome" });
  const approve = page.getByRole("dialog", { name: "Approve and publish Welcome?" });
  // The page settles under the banner as the email loads: the click is tried until it lands.
  await expect(async () => {
    if (!(await approve.isVisible())) {
      await mouseClick(page, request.getByRole("button", { name: "Review and publish" }));
    }
    await expect(approve).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(approve.getByRole("figure", { name: "Their note" })).toContainText(
    "For Monday's arrivals",
  );
  const goes = approve.getByRole("region", { name: "What goes live" });
  await expect(goes).toContainText("Welcome goes live for the first time.");
  // The Brand that goes with it is said in the review itself, not only under its buttons.
  await expect(goes.getByRole("note")).toContainText("Also goes live: your sender.");
  // No list of everything a new email holds, and no row with nothing under it.
  await expect(approve.getByRole("list", { name: "Added" })).toHaveCount(0);
  await expect(approve).not.toContainText("Fields it uses");
  await expect(approve).not.toContainText(/within a minute/);
  await shoot(page, "c-approve-first-publish");
  await expect(approve.getByRole("button", { name: "Approve and publish" })).toBeEnabled();
  await mouseClick(page, approve.getByRole("button", { name: "Approve and publish" }));
  await expect(page.getByRole("status").filter({ hasText: "Welcome is live" })).toBeVisible();
});
