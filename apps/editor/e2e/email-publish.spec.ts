import { expect, test, type Page } from "@playwright/test";
import {
  asPerson,
  joinAs,
  publishButton,
  seedPerson,
  signIn,
  signInWithLink,
  type SeededPerson,
} from "./seed.ts";
import { changesItem, mouseClick, openTemplateNamed, seeWhatChanged } from "./ui.ts";

/**
 * Each email publishes on its own (docs/adr/0053): its Publish, an Editor's "Ask a Manager to
 * publish" and a Manager's approval, and its History's Compare and Go back. Driven with the
 * mouse, as people do.
 */

test.use({ viewport: { width: 1280, height: 860 } });

const SHOTS = process.env.LIVERY_E2E_SHOTS;

const schema = { type: "object", properties: { firstName: { type: "string" } } };
const welcome = {
  template: "welcome",
  schema,
  sample: { firstName: "Ada" },
  slots: { subject: "Welcome aboard", body: "<p>Hi {{ firstName }}</p>" },
};

/** A Workspace "Acme" with two emails drafted, Welcome and Receipt, and nothing published. */
async function twoEmails(): Promise<SeededPerson> {
  const owner = await seedPerson({ Acme: welcome });
  const workspaceId = owner.workspaces.Acme!;
  await asPerson(owner, workspaceId, "PUT", "/v1/templates/receipt", {
    schema,
    sample: { firstName: "Ada" },
  });
  for (const [slot, value] of Object.entries({ subject: "Your receipt", body: "<p>Paid</p>" })) {
    await asPerson(owner, workspaceId, "PUT", `/v1/templates/receipt/slots/${slot}/en-US`, {
      value,
    });
  }
  return owner;
}

/** What recipients of `template` get now: its live subject, or null while it isn't live. */
async function liveSubject(owner: SeededPerson, template: string): Promise<string | null> {
  try {
    const response = await asPerson(owner, owner.workspaces.Acme!, "POST", "/v1/preview", {
      template,
      live: true,
    });
    const { subject } = (await response.json()) as { subject: string };
    return subject;
  } catch (error) {
    // Not in what's live (404): nothing published has it.
    if (String(error).includes("404")) return null;
    throw error;
  }
}

async function shoot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function openEmail(page: Page, key: string): Promise<void> {
  await openTemplateNamed(page, key);
  await expect(page.getByLabel("Subject", { exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
}

test("an Editor asks a Manager to publish one email; the Manager approves it from Waiting for you, seeing before and after, and only it goes live", async ({
  browser,
  page,
}) => {
  const owner = await twoEmails();
  // Welcome is live as "Welcome aboard"; Receipt has never been published.
  await asPerson(owner, owner.workspaces.Acme!, "POST", "/v1/publish", {
    only: { templates: ["welcome"] },
  });
  const editor = await joinAs(owner, "Acme", "editor");

  // The Editor changes Welcome and asks.
  await signInWithLink(page, editor.email);
  await openEmail(page, "welcome");
  await expect(publishButton(page)).toHaveCount(0);
  await page.getByLabel("Subject", { exact: true }).fill("Welcome to Acme");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  const ask = page.getByRole("main").getByRole("button", { name: "Ask a Manager to publish" });
  await mouseClick(page, ask);
  const dialog = page.getByRole("dialog", { name: "Ask a Manager to publish Welcome?" });
  await expect(dialog).toContainText("Subject changed");
  await seeWhatChanged(dialog);
  await expect(dialog).toContainText("Welcome to Acme");
  // Only this email's changes: Receipt isn't in it.
  await expect(dialog).not.toContainText("Your receipt");
  // The Editor sees Ready to send? before asking, as a Manager does before publishing.
  await expect(dialog.getByRole("region", { name: "Ready to send?" })).toContainText(
    /suggestion|Nothing to fix/,
  );
  await dialog.getByLabel("Note for the Manager (optional)").fill("For the spring campaign");
  await shoot(page, "editor-asks");
  await mouseClick(page, dialog.getByRole("button", { name: "Send request" }));
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText(
    "Sent to your Managers",
  );
  await expect(
    page.getByRole("main").getByRole("button", { name: "Asked a Manager" }),
  ).toBeDisabled();
  await expect(page.getByRole("region", { name: "Request to publish Welcome" })).toContainText(
    "For the spring campaign",
  );
  expect(await liveSubject(owner, "welcome")).toBe("Welcome aboard");

  // The Manager sees it waiting on Emails and approves it on the email.
  const manager = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await signIn(manager, owner);
  const waiting = manager.getByRole("region", { name: /Waiting for you/ });
  await expect(waiting).toContainText("Welcome");
  await expect(waiting).toContainText("asked");
  await shoot(manager, "waiting-for-you");
  await mouseClick(manager, waiting.getByRole("link", { name: "Review" }));
  const request = manager.getByRole("region", { name: "Request to publish Welcome" });
  await expect(request).toContainText("For the spring campaign");
  await manager.waitForLoadState("networkidle");
  await shoot(manager, "manager-reviews");
  await mouseClick(manager, request.getByRole("button", { name: "Review and publish" }));
  // Approving shows what the Editor changed, before and after, and Ready to send? first.
  const approve = manager.getByRole("dialog", { name: "Approve and publish Welcome?" });
  await expect(approve).toContainText("For the spring campaign");
  await expect(approve.getByRole("region", { name: "Ready to send?" })).toBeVisible();
  await expect(approve).toContainText("Welcome aboard");
  await expect(approve).toContainText("Welcome to Acme");
  await shoot(manager, "manager-approves");
  expect(await liveSubject(owner, "welcome")).toBe("Welcome aboard");
  await mouseClick(manager, approve.getByRole("button", { name: "Approve and publish" }));
  await expect(manager.getByRole("status").filter({ hasText: /\S/ })).toContainText(
    "Welcome is live",
  );
  await expect(approve).toBeHidden();
  await expect(request).toBeHidden();

  expect(await liveSubject(owner, "welcome")).toBe("Welcome to Acme");
  expect(await liveSubject(owner, "receipt")).toBeNull();
  // On Emails, Welcome is live and Receipt still waits for its first publish.
  await manager
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: /^Emails/ })
    .click();
  await expect(manager.getByRole("link", { name: /Welcome/ })).toContainText("Live");
  await expect(manager.getByRole("link", { name: /Receipt/ })).toContainText("Not published yet");
  await expect(manager.getByRole("region", { name: /Waiting for you/ })).toHaveCount(0);
  await manager.close();
});

test("a Manager publishes one email; its History compares an earlier publish and goes back to it", async ({
  page,
}) => {
  const owner = await twoEmails();
  await signIn(page, owner);
  await openEmail(page, "welcome");

  // The first publish: only Welcome goes live.
  await mouseClick(page, publishButton(page));
  const first = page.getByRole("dialog", { name: "Publish Welcome?" });
  // Welcome alone, the first time too: nothing else goes with it.
  await expect(first).toContainText("Welcome goes live for the first time.");
  await expect(first).toContainText("Publishes Welcome only.");
  // Ready to send? has run, so Publish Welcome stays where the mouse aims.
  await expect(first.getByRole("region", { name: "Ready to send?" })).toContainText("suggestion");
  await shoot(page, "publish-email");
  await mouseClick(page, first.getByRole("button", { name: "Publish Welcome" }));
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText("Welcome is live");
  await expect(publishButton(page)).toBeDisabled();
  expect(await liveSubject(owner, "welcome")).toBe("Welcome aboard");
  expect(await liveSubject(owner, "receipt")).toBeNull();

  // A second publish of it.
  await page.getByLabel("Subject", { exact: true }).fill("Welcome, friend");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await mouseClick(page, publishButton(page));
  const second = page.getByRole("dialog", { name: "Publish Welcome?" });
  await expect(second).toContainText("Subject changed");
  await expect(second.getByRole("region", { name: "Ready to send?" })).toContainText("suggestion");
  await mouseClick(page, second.getByRole("button", { name: "Publish Welcome" }));
  await expect(second).toBeHidden();
  await expect.poll(() => liveSubject(owner, "welcome")).toBe("Welcome, friend");

  // History: the live one, then the first, which compares and goes back.
  await mouseClick(page, await changesItem(page, "History"));
  const history = page.getByRole("dialog", { name: "Welcome: history" });
  const entries = history
    .getByRole("list", { name: "Publishes of this email" })
    .getByRole("listitem");
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText("Live now");
  await expect(entries.last()).toContainText("First published");
  await shoot(page, "history");
  await mouseClick(page, entries.last().getByRole("button", { name: "Compare" }));
  const compare = page.getByRole("dialog", { name: "Welcome: then and now" });
  await expect(compare.getByRole("region", { name: "Live now" })).toContainText("Welcome, friend");
  await expect(compare).toContainText("Welcome aboard");
  // Its preview text too, and the subject that differs is highlighted on both sides (#83).
  await expect(compare.getByRole("region", { name: "Live now" })).toContainText("Preview text");
  await expect(compare.locator("dd[data-changed]").first()).toBeVisible();
  await shoot(page, "compare");
  await mouseClick(page, compare.getByRole("button", { name: "Go back to this version" }));
  const goBack = page.getByRole("dialog", { name: /^Go back to how Welcome was on/ });
  await expect(goBack).toContainText("Your other emails and your Brand stay as they are");
  await mouseClick(page, goBack.getByRole("button", { name: "Go back", exact: true }));
  await expect(history.getByRole("status")).toContainText("Welcome is back to how it was");
  await expect(entries).toHaveCount(3);
  await expect(entries.first()).toContainText("Went back to an earlier version");
  await history.getByRole("button", { name: "Done" }).click();

  expect(await liveSubject(owner, "welcome")).toBe("Welcome aboard");
  expect(await liveSubject(owner, "receipt")).toBeNull();
  // The draft went back too: nothing waits to publish in it.
  await expect(page.getByLabel("Subject", { exact: true })).toHaveText("Welcome aboard");
  await expect(publishButton(page)).toBeDisabled();
});

test("the Brand publishes from its page, listing the emails it changes", async ({ page }) => {
  const owner = await twoEmails();
  const workspaceId = owner.workspaces.Acme!;
  await asPerson(owner, workspaceId, "POST", "/v1/publish", { only: { templates: ["welcome"] } });
  await asPerson(owner, workspaceId, "PUT", "/v1/theme/senderName", { value: "Acme Travel" });
  await signIn(page, owner);
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: /^Brand/ })
    .click();
  await expect(page.getByRole("heading", { name: "Brand" })).toBeVisible();
  await page.waitForLoadState("networkidle");

  await mouseClick(page, publishButton(page));
  const dialog = page.getByRole("dialog", { name: "Publish Brand?" });
  const changes = dialog.getByRole("region", { name: "Emails this changes" });
  await expect(changes).toContainText("This email changes");
  await expect(changes).toContainText("Welcome");
  // Receipt isn't live, so the Brand doesn't change it yet.
  await expect(changes).not.toContainText("Receipt");
  // The Brand's first publish: it goes live, with no list of what's in it.
  await expect(dialog.getByRole("region", { name: "What goes live" })).toHaveText(
    "Your Brand (sender) goes live for the first time.",
  );
  // A Brand publish lists what the Brand can cause, not each email's own suggestions (its
  // missing preview text): with nothing of the kind, there's no Ready to send? box at all.
  await expect(dialog.getByRole("region", { name: "Ready to send?" })).toHaveCount(0);
  await expect(dialog).toContainText("Publishes your Brand, which every live email uses.");
  await shoot(page, "publish-brand");
  await mouseClick(page, dialog.getByRole("button", { name: "Publish Brand" }));
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText("Brand is live");
  await expect(publishButton(page)).toBeDisabled();
});

test("on a phone, an email's request and its Approve fit, with no sideways scroll", async ({
  page,
}) => {
  const owner = await twoEmails();
  const editor = await joinAs(owner, "Acme", "editor");
  await asPerson(
    editor as unknown as SeededPerson,
    owner.workspaces.Acme!,
    "POST",
    "/v1/publish-requests",
    { note: "Ready to go", only: { templates: ["welcome"] } },
  );
  await signIn(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("region", { name: /Waiting for you/ })).toContainText("Welcome");
  const request = page.getByRole("region", { name: "Request to publish Welcome" });
  const review = page.getByRole("link", { name: "Review" });
  // The page settles at the phone's width as its lists load: a click aimed while it moves
  // misses Review, so it's clicked until the email opens.
  await expect(async () => {
    if (await review.isVisible()) await mouseClick(page, review);
    await expect(request).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(request.getByRole("button", { name: "Review and publish" })).toBeVisible();
  await expect(publishButton(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shoot(page, "phone-request");
  const sideways = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(sideways).toBeLessThanOrEqual(0);
});
