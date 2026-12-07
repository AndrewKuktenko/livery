import { expect, test, type Locator, type Page } from "@playwright/test";
import { TRANSPARENT_PNG } from "../../api/test/fixtures/images.ts";
import {
  body,
  designer,
  openDesigner,
  PHONE,
  properties,
  saved,
  seedDesign,
  shot,
  showView,
  template,
} from "./designer-kit.ts";
import { asPerson, mailTo, openEmailPublish, seedPerson, signIn } from "./seed.ts";
import { mouseClick, openFromHeader } from "./ui.ts";

/**
 * The pages around the designer, driven with the real mouse at a computer's and a phone's width:
 * Send test on an unfinished draft (docs/adr/0092), the problems the Publish review, Send test
 * and the Inbox view list (each opening its block, from every view), the email's name in the
 * title, "Saving…" beside Publish, and New email's Name help.
 */

const WIDE = { width: 1280, height: 860 };
const SIZES = [
  { name: "1280", viewport: WIDE },
  { name: "390", viewport: PHONE },
] as const;

const PHOTO = "https://cdn.harbour.example/harbour.png";
const hi = { id: "el_hi", type: "text" };
const hiText = { "el_hi.text": "<p>Hi {{ firstName }}, see you soon.</p>" };

test.beforeEach(async ({ page }) => {
  await page.route("https://cdn.harbour.example/**", (route) =>
    route.fulfill({ body: Buffer.from(TRANSPARENT_PNG), contentType: "image/png" }),
  );
});

function sendTestDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: "Send a test" });
}

/** Opens Send test from the email's header, with the mouse. */
async function openSendTest(page: Page): Promise<Locator> {
  const button = page.getByRole("main").getByRole("button", { name: "Send test" }).first();
  await button.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await openFromHeader(page, button, sendTestDialog(page));
  await expect(sendTestDialog(page).getByLabel("Send a test to")).toBeVisible();
  return sendTestDialog(page);
}

function publishReview(page: Page): Locator {
  return page.getByRole("dialog", { name: "Publish Booking confirmed?" });
}

/** The Publish review's "Ready to send?", once its checks have run. */
async function readyToSend(page: Page): Promise<Locator> {
  await openEmailPublish(page, "Booking confirmed");
  const list = publishReview(page).getByRole("region", { name: "Ready to send?" });
  await expect(list).toBeVisible();
  await expect(list).not.toContainText("Checking links");
  return list;
}

/** The block named `name` on the canvas, selected. */
function block(page: Page, name: RegExp): Locator {
  return body(page).getByRole("button", { name, pressed: true }).first();
}

/** Nothing a manager reads names an Element or a Slot. */
async function saysNoIds(scope: Locator): Promise<void> {
  await expect(scope).not.toContainText(/el_[a-z0-9]|\bSlot\b|\bElement\b/);
}

for (const { name, viewport } of SIZES) {
  test.describe(`at ${name} px`, () => {
    test("Send test on a draft with something to fix before publishing sends it, and lists what's to fix, each opening its block", async ({
      page,
    }) => {
      const person = await seedDesign([hi, { id: "el_photo", type: "image", src: PHOTO }], hiText);
      await openDesigner(page, person, viewport);

      const dialog = await openSendTest(page);
      const send = dialog.getByRole("button", { name: "Send test", exact: true });
      await expect(send).toBeEnabled();
      const toFix = dialog.getByRole("group", { name: "Fix before publishing" });
      await expect(toFix).toContainText("You can send a test as it is now.");
      await expect(toFix.getByRole("link")).toHaveText(
        /An image has no description\. Write what it shows, for people who can't see images\./,
      );
      // The email it sends is shown under it, as it is now: not an older one, and nothing twice.
      await expect(dialog).not.toContainText("This is how the email looked before");
      await expect(dialog.getByText("An image has no description")).toHaveCount(1);
      await saysNoIds(dialog);

      await mouseClick(page, send);
      await expect(dialog.getByRole("status")).toContainText(`Sent a test to ${person.email}`);
      await expect(toFix).toContainText("Sent as it is now. Fix these before publishing:");
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      await saysNoIds(dialog);
      const mail = (await mailTo(person.email)).filter((m) => m.subject.startsWith("[Test]"));
      expect(mail).toMatchObject([{ subject: "[Test] Your booking is confirmed" }]);
      await toFix.scrollIntoViewIfNeeded();
      await shot(page, `D-M1-sent-with-problems-${name}`);

      // The problem opens its block: the dialog closes and the image is selected.
      await mouseClick(page, toFix.getByRole("link"));
      await expect(dialog).toBeHidden();
      await expect(block(page, /^Image/)).toHaveAttribute("aria-pressed", "true");
      await expect(block(page, /^Image/)).toBeInViewport();
    });

    test("where no email can be made from the draft, Send test is greyed, says how many problems to fix first, and lists them", async ({
      page,
    }) => {
      const person = await seedDesign([hi], { "el_hi.text": "<p>Hi {{ firstName </p>" });
      await openDesigner(page, person, viewport);

      const dialog = await openSendTest(page);
      const send = dialog.getByRole("button", { name: /^Fix \d+ problems? first$/ });
      await expect(send).toBeDisabled();
      await expect(dialog.getByRole("button", { name: "Send test", exact: true })).toHaveCount(0);
      const toFix = dialog.getByRole("group", { name: "Fix before sending a test" });
      await expect(toFix).toContainText("A test can't be sent until these are fixed:");
      const rows = toFix.getByRole("listitem");
      const count = await rows.count();
      expect(count).toBeGreaterThan(0);
      await expect(send).toHaveText(
        `Fix ${String(count)} ${count === 1 ? "problem" : "problems"} first`,
      );
      await saysNoIds(dialog);
      await toFix.scrollIntoViewIfNeeded();
      await shot(page, `D-M1-fix-problems-first-${name}`);
      expect((await mailTo(person.email)).filter((m) => m.subject.startsWith("[Test]"))).toEqual(
        [],
      );
    });

    test("an Image block with no picture is one plain problem, and opens the block from the Inbox view too", async ({
      page,
    }) => {
      const person = await seedDesign(
        [hi, { id: "el_new", type: "image", src: "https://" }],
        hiText,
      );
      await openDesigner(page, person, viewport);

      // The empty block on the canvas, and the name Properties gives the selected block.
      const emptyImage = body(page).getByRole("listitem", { name: "Image", exact: true });
      const selectedName = properties(page).getByRole("heading", { level: 3 });

      // The Inbox view shows the email as a test would send it, with what's to fix above it.
      await showView(page, "Inbox");
      const inbox = designer(page).getByRole("group", { name: "Fix before publishing" });
      await expect(inbox.getByRole("listitem")).toHaveText([
        "An Image block is empty: add an image or delete it.",
      ]);
      await expect(inbox).not.toContainText("Booking confirmed");
      await expect(designer(page)).not.toContainText("comes from");
      await expect(designer(page)).not.toContainText("This is how the email looked before");
      await inbox.scrollIntoViewIfNeeded();
      await shot(page, `D-inbox-problem-${name}`);

      // From the Publish review, with the designer still on Inbox: the canvas comes back first.
      const list = await readyToSend(page);
      const mustFix = list.getByRole("group", { name: "Fix before publishing" });
      await expect(mustFix.getByRole("listitem")).toHaveText([
        "An Image block is empty: add an image or delete it.",
      ]);
      await expect(list).not.toContainText("comes from");
      await shot(page, `D-empty-image-publish-${name}`);
      await mouseClick(page, mustFix.getByRole("link"));
      await expect(publishReview(page)).toBeHidden();
      await expect(selectedName).toHaveText("Image");
      await expect(emptyImage).toBeInViewport();
      await expect(
        designer(page)
          .getByRole("group", { name: "Preview width" })
          .getByRole("button", { name: "Inbox", exact: true }),
      ).toHaveAttribute("aria-pressed", "false");

      // And from the Inbox view's own list.
      await showView(page, "Inbox");
      const again = designer(page).getByRole("group", { name: "Fix before publishing" });
      await again.scrollIntoViewIfNeeded();
      await mouseClick(page, again.getByRole("link"));
      await expect(selectedName).toHaveText("Image");
      await expect(emptyImage).toBeInViewport();
      await shot(page, `D-jump-from-inbox-${name}`);
    });

    test("a problem shows “›” only when it opens something", async ({ page }) => {
      // One problem about a block (it reads a field the email doesn't have), one about the email
      // as a whole (it can't be made with its fields' examples).
      const person = await seedDesign([hi], { "el_hi.text": "<p>Hi {{ nobody }}.</p>" });
      await openDesigner(page, person, viewport);

      const list = await readyToSend(page);
      const rows = list.getByRole("group", { name: "Fix before publishing" }).getByRole("listitem");
      await expect(rows.first()).toBeVisible();
      // A field never made and one removed since read the same: the text names it, and it goes.
      await expect(rows.first()).toContainText(
        "uses a field this email doesn't have, named in its text as nobody. Remove it from the text.",
      );
      const count = await rows.count();
      let links = 0;
      for (let index = 0; index < count; index++) {
        const row = rows.nth(index);
        const opens = (await row.getByRole("link").count()) > 0;
        if (opens) links += 1;
        await expect(row.locator("svg")).toHaveCount(opens ? 1 : 0);
      }
      expect(links).toBeGreaterThan(0);
      expect(links).toBeLessThan(count);
      await saysNoIds(list);
      await shot(page, `D-chevron-only-when-clickable-${name}`);
    });

    test("the Inbox view says in plain words that it shows the email from before a problem, and captions each phone above it", async ({
      page,
    }) => {
      const person = await seedDesign([hi], hiText);
      const workspace = person.workspaces.Harbour!;
      await openDesigner(page, person, viewport);
      await showView(page, "Inbox");
      const view = designer(page);
      await expect(view.getByText("In the inbox", { exact: true })).toBeVisible();

      // Each phone's caption is above its phone.
      for (const [caption, phone] of [
        ["In the inbox", view.getByRole("article", { name: "This email in the inbox" })],
        ["Opened, in dark mode", view.locator('iframe[title="The opened email, in dark mode"]')],
      ] as const) {
        const words = await view.locator("figcaption").filter({ hasText: caption }).boundingBox();
        const shown = await phone.boundingBox();
        expect(words!.y + words!.height).toBeLessThanOrEqual(shown!.y);
      }
      await view.locator("figcaption").filter({ hasText: "dark mode" }).scrollIntoViewIfNeeded();
      await shot(page, `D-inbox-captions-${name}`);

      // The draft stops compiling (as mid-edit): the last email stays, under what's wrong.
      await asPerson(person, workspace, "PUT", `/v1/templates/${template}/slots/el_hi.text/en-US`, {
        value: "<p>Hi {{ firstName </p>",
      });
      await showView(page, "Desktop");
      await showView(page, "Inbox");
      const toFix = view.getByRole("group", { name: "Fix before publishing" });
      await expect(toFix).toBeVisible();
      await expect(toFix).not.toContainText("Booking confirmed");
      await saysNoIds(toFix);
      await expect(
        view.getByText(
          "This is how the email looked before the problem above. Fix it to see your latest changes.",
        ),
      ).toBeVisible();
      await expect(view).not.toContainText("last version of this draft");
      await expect(view.getByRole("article", { name: "This email in the inbox" })).toBeVisible();
      await toFix.scrollIntoViewIfNeeded();
      await shot(page, `D-inbox-before-the-problem-${name}`);
    });

    test("the email's name in the title renames with a click, its text selected", async ({
      page,
    }) => {
      const person = await seedDesign([hi], hiText);
      await openDesigner(page, person, viewport);
      const title = page.getByRole("heading", { level: 1 });
      await expect(title).toHaveText("Booking confirmed");

      await mouseClick(page, title.getByRole("button", { name: "Booking confirmed" }));
      const field = title.getByRole("textbox", { name: "Email name" });
      await expect(field).toBeFocused();
      expect(
        await field.evaluate((input: HTMLInputElement) =>
          input.value.slice(input.selectionStart!, input.selectionEnd!),
        ),
      ).toBe("Booking confirmed");
      await shot(page, `D-title-rename-${name}`);
      // Typing replaces it; Enter keeps it.
      await page.keyboard.type("Your stay is booked");
      await page.keyboard.press("Enter");
      await expect(title).toHaveText("Your stay is booked");
      await expect(title.getByRole("textbox")).toHaveCount(0);
      await page.reload();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your stay is booked");

      // Escape leaves it as it was.
      await mouseClick(page, title.getByRole("button", { name: "Your stay is booked" }));
      await page.keyboard.type("Something else");
      await page.keyboard.press("Escape");
      await expect(title).toHaveText("Your stay is booked");
    });

    test("“Saving…” beside Publish moves none of the header's buttons", async ({ page }) => {
      const person = await seedDesign([hi], hiText);
      await openDesigner(page, person, viewport);
      const main = page.getByRole("main");
      const publish = main.getByRole("button", { name: "Publish", exact: true });
      const sendTest = main.getByRole("button", { name: "Send test" }).first();
      const subject = page.getByRole("textbox", { name: "Subject" });
      await subject.scrollIntoViewIfNeeded();
      await expect(publish).toBeEnabled();
      const places = async () => ({
        publish: await publish.boundingBox(),
        sendTest: await sendTest.boundingBox(),
      });
      const before = await places();

      // The save is held, so "Saving…" stays to be measured.
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route("**/v1/templates/*/slots/subject/**", async (route) => {
        await held;
        await route.continue();
      });
      await mouseClick(page, subject);
      await page.keyboard.type(" today");
      await expect(main.getByText("Saving…", { exact: true })).toBeVisible();
      await expect(publish).toBeDisabled();
      expect(await places()).toEqual(before);
      await shot(page, `D-saving-${name}`);

      release();
      await saved(page);
      await expect(publish).toBeEnabled();
      await expect(main.getByText("Saving…", { exact: true })).toHaveCount(0);
      expect(await places()).toEqual(before);
    });
  });
}

for (const { name, viewport } of SIZES) {
  test(`New email's Name help stays inside the dialog and off the field, at ${name} px`, async ({
    page,
  }) => {
    const person = await seedPerson({});
    await page.setViewportSize(WIDE);
    await signIn(page, person);
    await page.setViewportSize(viewport);
    await page.waitForLoadState("networkidle");
    await mouseClick(page, page.getByRole("button", { name: "New email" }).first());
    const dialog = page.getByRole("dialog", { name: "New email" });
    await expect(dialog).toBeVisible();

    const about = dialog.getByRole("button", { name: "About Name" });
    const help = page.getByRole("tooltip").filter({ hasText: "Only your team sees it" });
    // Once the dialog has stopped moving in: a click aimed while it does lands beside the "i".
    await expect(async () => {
      if ((await about.getAttribute("aria-expanded")) !== "true") await mouseClick(page, about);
      await expect(help).toBeVisible({ timeout: 1000 });
    }).toPass();
    await shot(page, `D-new-email-name-help-${name}`);
    const tip = (await help.boundingBox())!;
    const around = (await dialog.boundingBox())!;
    const field = (await dialog.getByLabel("Name", { exact: true }).boundingBox())!;
    expect(tip.x).toBeGreaterThanOrEqual(around.x);
    expect(tip.x + tip.width).toBeLessThanOrEqual(around.x + around.width);
    expect(tip.y).toBeGreaterThanOrEqual(around.y);
    const apart =
      tip.y + tip.height <= field.y ||
      tip.y >= field.y + field.height ||
      tip.x + tip.width <= field.x ||
      tip.x >= field.x + field.width;
    expect(apart).toBe(true);
  });
}
