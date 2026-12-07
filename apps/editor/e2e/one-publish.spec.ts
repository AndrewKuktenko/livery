import { expect, test, type Locator, type Page } from "@playwright/test";
import { asPerson, publishButton, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { mouseClick, openTemplateNamed, switcher, seeWhatChanged } from "./ui.ts";

/**
 * One Publish (docs/adr/0074): an email's Publish takes the Brand and details changes it shows
 * along, under "Also going live", ticked by default, and the Brand always the first time; it
 * publishes only what its review showed; and leaving a Workspace with an unsaved edit, "Leave
 * anyway", drops it. Driven with the real mouse.
 */

test.use({ viewport: { width: 1280, height: 900 } });

const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shoot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** A 1×1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Your booking", body: "<p>Booked</p>" },
};

/** Someone who signed up and made Welcome from its Starter in the editor; no Brand yet. */
async function withWelcome(): Promise<{ person: SeededPerson; workspaceId: string }> {
  const person = await seedPerson({ Acme: booking });
  const workspaceId = person.workspaces.Acme!;
  await asPerson(person, workspaceId, "PUT", "/v1/templates/welcome", {
    schema: { type: "object", properties: {} },
    sample: {},
    source: "editor",
    name: "Welcome",
    starter: "welcome",
  });
  return { person, workspaceId };
}

/** The changed draft paths of Version `number`. */
async function versionChanges(person: SeededPerson, workspaceId: string, number: number) {
  const response = await asPerson(person, workspaceId, "GET", `/v1/versions/${String(number)}`);
  const { diff } = (await response.json()) as {
    diff: { added: string[]; changed: string[]; removed: string[] };
  };
  return [...diff.added, ...diff.changed, ...diff.removed];
}

/** The draft paths still waiting to publish. */
async function waiting(person: SeededPerson, workspaceId: string): Promise<string[]> {
  const response = await asPerson(person, workspaceId, "GET", "/v1/drafts");
  const { changes } = (await response.json()) as {
    changes: { added: string[]; changed: string[]; removed: string[] };
  };
  return [...changes.added, ...changes.changed, ...changes.removed];
}

async function liveSubject(person: SeededPerson, workspaceId: string, template: string) {
  const response = await asPerson(person, workspaceId, "POST", "/v1/preview", {
    template,
    live: true,
  });
  return ((await response.json()) as { subject: string }).subject;
}

function subject(page: Page): Locator {
  return page.getByLabel("Subject", { exact: true });
}

async function saved(page: Page): Promise<void> {
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
}

test("a logo added inside an email goes live with its first publish; later Brand changes go along unless unticked", async ({
  page,
}) => {
  const { person, workspaceId } = await withWelcome();
  await signIn(page, person);
  await openTemplateNamed(page, "welcome");
  await page.waitForLoadState("networkidle");

  // The logo, added from the email's own Logo block: a Brand draft.
  const designer = page.getByRole("region", { name: "Email designer" });
  await mouseClick(page, designer.getByTestId("logo-placeholder"));
  const ask = designer.getByRole("region", { name: "Add your logo" });
  const chooser = page.waitForEvent("filechooser");
  await mouseClick(page, ask.getByRole("button", { name: "Upload your logo" }));
  await (await chooser).setFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG });
  await expect(ask).toHaveCount(0);
  await saved(page);

  // Its first publish says the Brand goes with it, and it does.
  await mouseClick(page, publishButton(page));
  const first = page.getByRole("dialog", { name: "Publish Welcome?" });
  const goes = first.getByRole("region", { name: "What goes live" });
  await expect(goes).toContainText("Welcome goes live for the first time.");
  await expect(goes).toContainText("Your Brand (logo) goes live with it.");
  await expect(first).toContainText(
    "Publishes Welcome and your Brand, which every live email uses.",
  );
  await expect(first.getByRole("region", { name: "Ready to send?" })).toContainText(
    /suggestion|Nothing to fix/,
  );
  await shoot(page, "one-publish-first-brand");
  await mouseClick(page, first.getByRole("button", { name: "Publish Welcome" }));
  const toast = page.getByRole("status").filter({ hasText: "Welcome is live" });
  await expect(toast).toBeVisible();
  // It says what's live, never a Version number, and repeats no warnings.
  await expect(toast).not.toContainText("Version");
  await expect(toast).not.toContainText("warning");
  expect(await versionChanges(person, workspaceId, 1)).toContain("theme/logoUrl");
  expect(await waiting(person, workspaceId)).not.toContain("theme/logoUrl");
  // It goes by itself.
  await expect(toast).toBeHidden({ timeout: 12_000 });

  // A colour changed on Brand later: it's offered along, ticked; unticked, it keeps waiting.
  await asPerson(person, workspaceId, "PUT", "/v1/theme/primaryColor", { value: "#0a7d5c" });
  await subject(page).fill("Welcome to Acme");
  await saved(page);
  await mouseClick(page, publishButton(page));
  const second = page.getByRole("dialog", { name: "Publish Welcome?" });
  const box = second.getByRole("checkbox", { name: "Also publish your colours" });
  await expect(box).toBeChecked();
  const summary = second.getByRole("region", { name: "What goes live" });
  await expect(summary).toContainText("Subject changed");
  // The Brand's change is named once, in its box, not again in the list of changes.
  await seeWhatChanged(second);
  await expect(second.getByRole("list", { name: "Changed" }).getByRole("listitem")).toHaveCount(1);
  await expect(second).toContainText(
    "Publishes Welcome and your Brand, which every live email uses.",
  );
  await shoot(page, "one-publish-along");
  await mouseClick(page, box);
  await expect(box).not.toBeChecked();
  await expect(second).toContainText("Publishes Welcome only.");
  await mouseClick(page, second.getByRole("button", { name: "Publish Welcome" }));
  await expect(second).toBeHidden();
  expect(await versionChanges(person, workspaceId, 2)).toEqual([
    "templates/welcome/slots/subject/en-US",
  ]);
  expect(await waiting(person, workspaceId)).toContain("theme/primaryColor");

  // Next time, left ticked, it goes along.
  await subject(page).fill("Welcome to Acme!");
  await saved(page);
  await mouseClick(page, publishButton(page));
  const third = page.getByRole("dialog", { name: "Publish Welcome?" });
  await expect(third.getByRole("checkbox", { name: "Also publish your colours" })).toBeChecked();
  await mouseClick(page, third.getByRole("button", { name: "Publish Welcome" }));
  await expect(third).toBeHidden();
  expect(await versionChanges(person, workspaceId, 3)).toContain("theme/primaryColor");
});

test("a change saved while Publish is open isn't published unseen: the review shows it first", async ({
  page,
}) => {
  const { person, workspaceId } = await withWelcome();
  await asPerson(person, workspaceId, "POST", "/v1/publish", {});
  await signIn(page, person);
  await openTemplateNamed(page, "welcome");
  await subject(page).fill("Spring is here");
  await saved(page);

  // The review reads the drafts as it opens: that read is what it shows.
  await page.waitForLoadState("networkidle");
  const read = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/v1/drafts" && response.ok(),
  );
  await mouseClick(page, publishButton(page));
  const dialog = page.getByRole("dialog", { name: "Publish Welcome?" });
  await read;
  await expect(dialog).toContainText("Subject changed");
  // A colleague saves meanwhile, in another tab.
  await asPerson(person, workspaceId, "PUT", "/v1/templates/welcome/slots/subject/en-US", {
    value: "Summer is here",
  });
  await mouseClick(page, dialog.getByRole("button", { name: "Publish Welcome" }));
  await expect(dialog.getByRole("alert")).toContainText("Welcome changed while this was open");
  await expect(dialog).toContainText("Summer is here");
  await shoot(page, "one-publish-changed-meanwhile");
  expect(await liveSubject(person, workspaceId, "welcome")).not.toBe("Summer is here");

  await mouseClick(page, dialog.getByRole("button", { name: "Publish Welcome" }));
  await expect(dialog).toBeHidden();
  expect(await liveSubject(person, workspaceId, "welcome")).toBe("Summer is here");
});

test("Leave anyway drops an edit that couldn't be saved: it isn't saved later", async ({
  page,
}) => {
  const { person, workspaceId } = await withWelcome();
  await signIn(page, person);
  await openTemplateNamed(page, "welcome");
  await page.waitForLoadState("networkidle");
  const draftSubject = async () => {
    const response = await asPerson(person, workspaceId, "POST", "/v1/preview", {
      template: "welcome",
    });
    return ((await response.json()) as { subject: string }).subject;
  };
  const before = await draftSubject();

  // Saving fails for now (the connection is down), so the edit waits to be retried.
  const slots = "**/v1/templates/welcome/slots/**";
  await page.route(slots, (route) =>
    route.request().method() === "PUT" ? route.abort("internetdisconnected") : route.fallback(),
  );
  await subject(page).fill("Never saved");
  await expect(page.getByRole("banner").getByText("Not saved", { exact: true })).toBeVisible({
    timeout: 10_000,
  });

  // Off to the Account area: it asks first, and Leave anyway leaves.
  await mouseClick(page, switcher(page));
  await mouseClick(
    page,
    page.getByRole("menu", { name: "Switch" }).getByRole("menuitemradio", { name: /^Op/ }),
  );
  const ask = page.getByRole("alertdialog", { name: "Leave with an unsaved edit?" });
  await expect(ask).toBeVisible();
  await shoot(page, "one-publish-leave-anyway");
  await mouseClick(page, ask.getByRole("button", { name: "Leave anyway" }));
  await expect(page).toHaveURL(/\/a\//);

  // The connection is back; the retries (2, 4 and 8 seconds apart) would have saved it.
  await page.unroute(slots);
  await page.waitForTimeout(9000);
  expect(await draftSubject()).toBe(before);
  expect(before).not.toBe("Never saved");
});
