import { expect, test, type Locator, type Page } from "@playwright/test";
import { asPerson, joinAs, mailTo, seedPerson, signInWithLink } from "./seed.ts";
import { goTo, mouseClick, openTemplateNamed } from "./ui.ts";

/**
 * A Viewer can't edit (spec #50, docs/adr/0048): on an email, its canvas and subject don't change
 * under their mouse and keys, and neither do the Brand or the details. They still send
 * themselves a test. Driven with the real mouse; nothing they do writes a draft.
 */

test.use({ viewport: { width: 1280, height: 900 } });

const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Your booking", body: "<p>Booked</p>" },
};

/** Writes a Viewer may make: renders, and their own test sends. */
const VIEWER_WRITES = /\/v1\/(preview|checks|test-sends|test-addresses)/;

/** Every write the page sends, but a Viewer's own. */
function writesOf(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.method() === "GET" || !url.pathname.startsWith("/v1/")) return;
    if (VIEWER_WRITES.test(url.pathname)) return;
    writes.push(`${request.method()} ${url.pathname}`);
  });
  return writes;
}

/** Clicks `target` with the mouse and types, as someone trying to change it would. */
async function typeInto(page: Page, target: Locator, text: string): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await mouseClick(page, target);
  await page.keyboard.type(text);
}

test("a Viewer can't change the canvas, the subject, the Brand or the details, and sends a test", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const workspaceId = owner.workspaces.Acme!;
  // Welcome, made from its starter in the editor: a design with a heading, text and a button.
  await asPerson(owner, workspaceId, "PUT", "/v1/templates/welcome", {
    schema: { type: "object", properties: {} },
    sample: {},
    source: "editor",
    name: "Welcome",
    starter: "welcome",
  });
  await asPerson(owner, workspaceId, "PUT", "/v1/theme/senderName", { value: "Acme Bookings" });
  const viewer = await joinAs(owner, "Acme", "viewer");
  const writes = writesOf(page);
  await signInWithLink(page, viewer.email);
  await openTemplateNamed(page, "welcome");
  await page.waitForLoadState("networkidle");
  await shot(page, "viewer-email-top");
  await expect(page.getByRole("main")).toContainText(
    "You can look at this email and send yourself a test.",
  );

  // The subject reads as it is, and typing into it changes nothing.
  const subject = page.getByRole("textbox", { name: "Subject", exact: true });
  await expect(subject).toHaveText("Welcome aboard!");
  await expect(subject).not.toBeEditable();
  await typeInto(page, subject, " now");
  await expect(subject).toHaveText("Welcome aboard!");
  await expect(page.getByRole("button", { name: "Options for the subject" })).toHaveCount(0);

  // The canvas: no blocks to add, and a block clicked shows its properties without a way to change them.
  const designer = page.getByRole("region", { name: "Email designer" });
  await expect(designer).toBeVisible();
  await expect(designer.getByRole("region", { name: "Blocks" })).toHaveCount(0);
  const canvas = designer.getByRole("list", { name: "Email", exact: true });
  const heading = canvas.getByRole("button", { name: /^Text/ }).filter({
    hasText: "Welcome aboard!",
  });
  await typeInto(page, heading, "Hello");
  await expect(canvas).toContainText("Welcome aboard!");
  await expect(canvas).not.toContainText("Hello");
  const properties = designer.getByRole("region", { name: "Properties" });
  await expect(
    properties.getByRole("textbox").and(page.locator("[contenteditable=true]")),
  ).toHaveCount(0);
  await expect(properties.getByRole("button", { name: /^Delete/ })).toHaveCount(0);
  // Dragging a block with the mouse moves nothing.
  const blocks = await canvas.getByRole("button").allInnerTexts();
  const box = (await heading.boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 4, box.y + box.height * 4, { steps: 8 });
  await page.mouse.up();
  expect(await canvas.getByRole("button").allInnerTexts()).toEqual(blocks);
  await shot(page, "viewer-email");

  // Send test works, to their own address. Back up to the email's header first.
  await page.mouse.wheel(0, -5000);
  await expect(page.getByRole("heading", { name: "Welcome", level: 1 })).toBeInViewport();
  await mouseClick(page, page.getByRole("main").getByRole("button", { name: "Send test" }).first());
  const dialog = page.getByRole("dialog", { name: "Send a test" });
  await expect(dialog.getByLabel("Send a test to")).toHaveValue(viewer.email);
  await mouseClick(page, dialog.getByRole("button", { name: "Send test" }));
  await expect(dialog.getByRole("status")).toContainText(`Sent a test to ${viewer.email}`);
  await expect
    .poll(async () => (await mailTo(viewer.email)).filter((m) => m.subject.startsWith("[Test]")))
    .toHaveLength(1);
  await mouseClick(page, dialog.getByRole("button", { name: "Done" }));

  // The Brand: shown, with nothing to upload, pick or type.
  await goTo(page, "Brand");
  await expect(page.getByRole("heading", { name: "Brand", level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: /^(Upload|Replace) logo/ })).toHaveCount(0);
  await expect(main.getByRole("button", { name: /^Options for/ })).toHaveCount(0);
  const senderName = main.getByLabel("Sender name", { exact: true });
  await expect(senderName).toHaveValue("Acme Bookings");
  await typeInto(page, senderName, "Someone else");
  await expect(senderName).toHaveValue("Acme Bookings");
  await expect(main.getByRole("button", { name: "Pick a colour" })).toHaveCount(0);
  await shot(page, "viewer-brand");

  // The details: shown, and typing changes nothing.
  await goTo(page, "Details");
  const name = main.getByLabel("Name", { exact: true });
  await expect(name).toHaveValue("Acme");
  await typeInto(page, name, " Corp");
  await expect(name).toHaveValue("Acme");

  // Nothing they did wrote a draft.
  await page.waitForLoadState("networkidle");
  expect(writes).toEqual([]);
});
