import { expect, test, type Locator, type Page } from "@playwright/test";
import { asPerson, publishButton, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { mouseClick, openFromHeader } from "./ui.ts";

/**
 * An email's Publish review, for a manager: the first time it says the email goes live, with no
 * list of changes; after that, its changes in one line, with the full list behind "See what
 * changed". It lists the checks of the email being published alone, under "Fix before
 * publishing" and "Suggestions", in plain words; a Publish that can't be pressed says why beside
 * it; and the line beside it says what it publishes. Driven with the real mouse.
 */

const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shoot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** Booking confirmed: an email with no preview text, which its own review would suggest. */
const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Your booking", body: "<p>Booked</p>" },
};

/** Someone with Booking confirmed, and "My first email" made in the editor from a blank design. */
async function withFirstEmail(
  elements: unknown[],
  texts: Record<string, string>,
  { preview = "A word from us" } = {},
): Promise<{ person: SeededPerson; workspaceId: string }> {
  const person = await seedPerson({ Acme: booking });
  const workspaceId = person.workspaces.Acme!;
  const put = (path: string, body: unknown) => asPerson(person, workspaceId, "PUT", path, body);
  await put("/v1/templates/first", {
    schema: { type: "object", properties: {} },
    sample: {},
    source: "editor",
    name: "My first email",
  });
  await put("/v1/templates/first/slots/subject/en-US", { value: "Hello from Acme" });
  if (preview) await put("/v1/templates/first/slots/preheader/en-US", { value: preview });
  await put("/v1/templates/first/body-design", { design: { version: 1, elements } });
  for (const [slot, value] of Object.entries(texts)) {
    await put(`/v1/templates/first/slots/${slot}/en-US`, { value });
  }
  return { person, workspaceId };
}

const hello = [{ id: "el_hi", type: "text" }];
const helloTexts = { "el_hi.text": "<p>Hello</p>" };

async function openPublish(page: Page): Promise<Locator> {
  const dialog = page.getByRole("dialog", { name: "Publish My first email?" });
  await expect(publishButton(page)).toBeEnabled();
  await openFromHeader(page, publishButton(page), dialog);
  return dialog;
}

async function saved(page: Page): Promise<void> {
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
}

/** Signs in and opens My first email, `width` wide. */
async function openFirst(page: Page, person: SeededPerson, workspaceId: string, width: number) {
  await signIn(page, person);
  await page.goto(`/w/${workspaceId}/templates/first`);
  await page.setViewportSize({ width, height: 900 });
  await expect(page.getByRole("heading", { name: "My first email" })).toBeVisible();
}

for (const width of [1280, 390]) {
  test.describe(`at ${String(width)} wide`, () => {
    test("the first publish says the email goes live, with no list of changes; a later one sums them up and unfolds", async ({
      page,
    }) => {
      const { person, workspaceId } = await withFirstEmail(hello, helloTexts);
      await openFirst(page, person, workspaceId, width);

      const first = await openPublish(page);
      const goes = first.getByRole("region", { name: "What goes live" });
      await expect(goes).toContainText("My first email goes live for the first time.");
      await expect(first.getByRole("button", { name: "See what changed" })).toHaveCount(0);
      for (const list of ["Added", "Changed", "Removed"]) {
        await expect(first.getByRole("list", { name: list })).toHaveCount(0);
      }
      // What Publish takes is said beside it.
      await expect(first).toContainText("Publishes My first email only.");
      // Another email's suggestion (Booking confirmed has no preview text) isn't this one's.
      const ready = first.getByRole("region", { name: "Ready to send?" });
      await expect(ready).toContainText("Nothing to fix");
      await expect(first).not.toContainText("Booking confirmed");
      await expect(first).not.toContainText("preview text, so inboxes");
      await shoot(page, `publish-first-${String(width)}`);
      await mouseClick(page, first.getByRole("button", { name: "Publish My first email" }));
      await expect(
        page.getByRole("status").filter({ hasText: "My first email is live" }),
      ).toBeVisible();

      // Nothing waits now, and the greyed Publish says so beside it.
      await expect(publishButton(page)).toBeDisabled();
      await expect(page.getByRole("main").getByText("Nothing to publish")).toBeVisible();

      // A later publish: one line, and the list on asking.
      await page.getByLabel("Subject", { exact: true }).fill("Hello again from Acme");
      await saved(page);
      const second = await openPublish(page);
      const summary = second.getByRole("region", { name: "What goes live" });
      await expect(summary).toContainText("Subject changed");
      await expect(summary).not.toContainText("for the first time");
      const more = second.getByRole("button", { name: "See what changed" });
      await expect(more).toHaveAttribute("aria-expanded", "false");
      await expect(second.getByRole("list", { name: "Changed" })).toHaveCount(0);
      await shoot(page, `publish-later-${String(width)}`);
      await mouseClick(page, more);
      await expect(more).toHaveAttribute("aria-expanded", "true");
      const changed = second.getByRole("list", { name: "Changed" });
      await expect(changed).toContainText("Subject");
      await expect(changed).toContainText("Hello again from Acme");
      await shoot(page, `publish-later-open-${String(width)}`);
    });

    test("a link recipients can't open reads in plain words, and the greyed Publish says why", async ({
      page,
    }) => {
      const { person, workspaceId } = await withFirstEmail(
        [
          {
            id: "el_book",
            type: "button",
            url: "http://localhost:5295/w/01HX/templates/first/preview",
          },
          { id: "el_pic", type: "image", src: "https://cdn.acme.example/room.jpg" },
        ],
        { "el_book.label": "Book now", "el_pic.alt": "A room" },
        // A suggestion of its own: no preview text.
        { preview: "" },
      );
      await openFirst(page, person, workspaceId, width);

      const dialog = await openPublish(page);
      const ready = dialog.getByRole("region", { name: "Ready to send?" });
      const fix = ready.getByRole("group", { name: "Fix before publishing" });
      await expect(fix).toContainText(
        'The link "Book now" goes to localhost:5295/…, which recipients can\'t open. Links need to start with https://',
      );
      const suggestions = ready.getByRole("group", { name: "Suggestions" });
      await expect(suggestions).toContainText("You can publish without these.");
      await expect(suggestions).toContainText("no preview text");
      // The old names, and a developer's words, are gone.
      await expect(ready.getByRole("group", { name: "Must fix" })).toHaveCount(0);
      await expect(ready.getByRole("group", { name: "Worth a look" })).toHaveCount(0);
      await expect(dialog).not.toContainText(/absolute|mailto|\bURL\b|href/);
      await expect(dialog).not.toContainText("Booking confirmed");

      await expect(dialog.getByRole("button", { name: "Publish My first email" })).toBeDisabled();
      // The greyed Publish's note (the other says where replies go).
      await expect(dialog.getByRole("note").filter({ hasText: /to publish$/ })).toHaveText(
        "Fix 1 problem to publish",
      );
      await shoot(page, `publish-must-fix-${String(width)}`);
    });
  });
}
