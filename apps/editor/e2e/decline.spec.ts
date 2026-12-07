import { expect, test, type Page } from "@playwright/test";
import { asPerson, joinAs, mailTo, seedPerson, signIn, signInWithLink } from "./seed.ts";
import { goTo, mouseClick, openTemplateNamed } from "./ui.ts";

/**
 * A Manager declines an Editor's request with a note (docs/adr/0083): the Editor is emailed, and
 * their email's page and the list of emails say who declined it and why, until they change it or
 * ask again. Driven with the mouse, as people do.
 */

test.use({ viewport: { width: 1280, height: 860 } });

const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shoot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** Sends the open "Ask a Manager" dialog's request, once its checks have settled it in place. */
async function sendRequest(page: Page): Promise<void> {
  const ask = page.getByRole("dialog", { name: "Ask a Manager to publish Welcome?" });
  await expect(ask.getByRole("region", { name: "Ready to send?" })).toContainText(
    /suggestion|Nothing to fix/,
  );
  await mouseClick(page, ask.getByRole("button", { name: "Send request" }));
  await expect(ask).toBeHidden();
}

const welcome = {
  template: "welcome",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Welcome aboard", body: "<p>Hi {{ firstName }}</p>" },
};

test("a Manager declines with a note; the Editor is emailed and sees who declined and why, until they ask again", async ({
  browser,
  page,
}) => {
  // Two people, two requests and an email between them: longer than most.
  test.slow();
  const owner = await seedPerson({ Acme: welcome });
  const workspaceId = owner.workspaces.Acme!;
  await asPerson(owner, workspaceId, "POST", "/v1/publish", { only: { templates: ["welcome"] } });
  const editor = await joinAs(owner, "Acme", "editor");

  // The Editor changes Welcome and asks.
  await signInWithLink(page, editor.email);
  await openTemplateNamed(page, "welcome");
  await page.getByLabel("Subject", { exact: true }).fill("Welcome to Acme");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await mouseClick(
    page,
    page.getByRole("main").getByRole("button", { name: "Ask a Manager to publish" }),
  );
  await sendRequest(page);
  // Their list of emails says it waits for a Manager.
  await goTo(page, "Emails");
  const row = page.getByRole("main").getByRole("link", { name: /Welcome/ });
  await expect(row).toContainText("Waiting for a Manager");
  await shoot(page, "c-editor-list-waiting-1280");

  // The Manager declines: a small dialog asks for a note, and nothing is declined until they say.
  const manager = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await signIn(manager, owner);
  await mouseClick(
    manager,
    manager.getByRole("region", { name: /Waiting for you/ }).getByRole("link", { name: "Review" }),
  );
  const request = manager.getByRole("region", { name: "Request to publish Welcome" });
  await mouseClick(manager, request.getByRole("button", { name: "Decline" }));
  const decline = manager.getByRole("dialog", { name: "Decline this request?" });
  await expect(decline).toBeVisible();
  await expect(request).toBeVisible();
  await decline.getByLabel("Note for them (optional)").fill("Keep the old subject for now");
  await shoot(manager, "c-decline-dialog-1280");
  await manager.setViewportSize({ width: 390, height: 844 });
  await shoot(manager, "c-decline-dialog-390");
  await manager.setViewportSize({ width: 1280, height: 860 });
  await mouseClick(manager, decline.getByRole("button", { name: "Decline request" }));
  await expect(decline).toBeHidden();
  await expect(request).toBeHidden();

  // The Editor is emailed, with the note.
  await expect
    .poll(async () => (await mailTo(editor.email)).map((mail) => mail.subject))
    .toContainEqual(expect.stringContaining("declined your change to Welcome"));
  const mail = (await mailTo(editor.email)).find((one) => one.subject.includes("declined"));
  expect(mail!.text).toContain("Keep the old subject for now");

  // Their list and the email's page say who declined, and why.
  await page.reload();
  await expect(row).toContainText(/Declined by .+: “Keep the old subject for now”/);
  await shoot(page, "c-editor-list-declined-1280");
  await mouseClick(page, row);
  const declined = page.getByRole("region", { name: "Your request was declined" });
  await expect(declined).toContainText(/Declined by .+: “Keep the old subject for now”/);
  await page.waitForLoadState("networkidle");
  await shoot(page, "c-editor-declined-1280");
  await page.setViewportSize({ width: 390, height: 844 });
  await shoot(page, "c-editor-declined-390");
  await page.setViewportSize({ width: 1280, height: 860 });

  // They change it: the decline was about what they had, so it goes; asking again waits again.
  await page.getByLabel("Subject", { exact: true }).fill("Welcome to Acme, friend");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await expect(declined).toBeHidden();
  await mouseClick(
    page,
    page.getByRole("main").getByRole("button", { name: "Ask a Manager to publish" }),
  );
  await sendRequest(page);
  await expect(
    page.getByRole("main").getByRole("button", { name: "Asked a Manager" }),
  ).toBeDisabled();
  await expect(declined).toBeHidden();
});
