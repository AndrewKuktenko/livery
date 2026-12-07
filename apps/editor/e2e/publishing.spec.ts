import { expect, test, type Page } from "@playwright/test";
import {
  asPerson,
  joinAs,
  openEmailPublish,
  publish,
  publishButton,
  seedPerson,
  signIn,
  signInWithLink,
} from "./seed.ts";
import {
  changesItem,
  goTo,
  mouseClick,
  openFromHeader,
  openTemplateNamed,
  pageState,
  WAITING,
  seeWhatChanged,
} from "./ui.ts";

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

async function openTemplate(page: Page, key: string): Promise<void> {
  await openTemplateNamed(page, key);
  await expect(page.getByLabel("Subject", { exact: true })).toBeVisible();
}

test("Publish first lists what goes live and who changed it; Cancel publishes nothing, Enter publishes", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await openTemplate(page, "booking.confirmed");
  await page.getByLabel("Subject", { exact: true }).fill("Booking confirmed");
  const header = page.getByRole("banner");
  await expect(header.getByText("Saved", { exact: true })).toBeVisible();

  const review = await openEmailPublish(page, "Booking confirmed");
  await expect(review).toContainText("Booking confirmed goes live for the first time.");
  await expect(review).toContainText("Publishes Booking confirmed only.");
  await review.getByRole("button", { name: "Cancel" }).click();
  await expect(review).toBeHidden();
  await expect(header).toContainText(WAITING);

  await openEmailPublish(page, "Booking confirmed");
  await expect(review.getByRole("button", { name: "Publish Booking confirmed" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText(
    "Booking confirmed is live",
  );
  await expect(pageState(page)).toHaveText("Live");
});

test("the header, the ⋯ menu and the Publish dialog count an email's changes alike, its details included", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await publish(page);
  await openTemplate(page, "booking.confirmed");
  await expect(pageState(page)).toHaveText("Live");

  // A text edit, then the details' example: two changes, wherever they're counted.
  await page.getByLabel("Subject", { exact: true }).fill("Booked!");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await expect(pageState(page)).toHaveText("1 change not live yet");
  // Your developers' new example for it, from their code.
  await asPerson(person, person.workspaces.Acme!, "PUT", "/v1/templates/booking.confirmed", {
    schema: booking.schema,
    sample: { firstName: "Grace" },
  });
  await page.reload();

  await expect(pageState(page)).toHaveText("2 changes not live yet");
  await expect(await changesItem(page, "See what changed")).toContainText("2 changes not live yet");
  await page.keyboard.press("Escape");
  const dialog = await openEmailPublish(page, "Booking confirmed");
  await expect(dialog).toContainText("Subject changed · Fields changed");
  await seeWhatChanged(dialog);
  await expect(dialog.getByRole("list", { name: "Changed" }).getByRole("listitem")).toHaveCount(2);
  await expect(dialog).toContainText("Booked!");
  // Who changed it is beside each change.
  await expect(dialog).toContainText("Op (you)");
  await expect(dialog).toContainText("Fields it uses");
});

test("an Editor asks a Manager to publish an email, with a note; it's sent to the Managers, who see it waiting for them", async ({
  page,
  browser,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const editor = await joinAs(owner, "Acme", "editor");
  await signInWithLink(page, editor.email);
  await openTemplate(page, "booking.confirmed");
  await page.getByLabel("Subject", { exact: true }).fill("Booking confirmed");
  const header = page.getByRole("banner");
  await expect(header.getByText("Saved", { exact: true })).toBeVisible();
  await expect(publishButton(page)).toHaveCount(0);

  const ask = page.getByRole("dialog", { name: "Ask a Manager to publish Booking confirmed?" });
  await openFromHeader(
    page,
    page.getByRole("main").getByRole("button", { name: "Ask a Manager to publish" }),
    ask,
  );
  await expect(ask).toContainText("Booking confirmed goes live for the first time.");
  await ask.getByLabel("Note for the Manager (optional)").fill("New subject line for the summer");
  // Once its checks are in, so the dialog doesn't grow under the mouse.
  await expect(ask.getByRole("region", { name: "Ready to send?" })).not.toContainText("Checking");
  await mouseClick(page, ask.getByRole("button", { name: "Send request" }));
  const sent = page.getByRole("status").filter({ hasText: "Sent to your Managers" });
  await expect(sent).toContainText("Waiting for you");
  // Nothing points at the developers' Publish requests page.
  await expect(sent.getByRole("link")).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Request to publish Booking confirmed" }),
  ).toContainText("New subject line for the summer");

  // The Owner sees it under Waiting for you, from the header at any width, and opens it.
  const manager = await (await browser.newContext()).newPage();
  await signIn(manager, owner);
  await manager.setViewportSize({ width: 390, height: 844 });
  const waiting = manager.getByRole("banner").getByRole("link", { name: /1\s*waiting for you/ });
  await mouseClick(manager, waiting);
  const list = manager.getByRole("region", { name: /^Waiting for you/ });
  await expect(list).toContainText("Booking confirmed");
  await expect(list).toContainText(editor.email);
  await mouseClick(manager, list.getByRole("link", { name: "Review" }));
  await expect(
    manager.getByRole("region", { name: "Request to publish Booking confirmed" }),
  ).toContainText("New subject line for the summer");
});

test("Go back to the live version puts one Template back as it's live, after asking", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await publish(page);
  const header = page.getByRole("banner");

  await openTemplate(page, "booking.confirmed");
  await expect(pageState(page)).toHaveText("Live");
  // Nothing to go back from while it's as it's live.
  await expect(await changesItem(page, "Go back to the live version")).toBeDisabled();
  await page.keyboard.press("Escape");
  const subject = page.getByLabel("Subject", { exact: true });
  await subject.fill("A subject nobody wanted");
  await expect(header.getByText("Saved", { exact: true })).toBeVisible();
  await expect(header).toContainText(WAITING);

  // Compare shows the live email beside the draft, then the change in words.
  await (await changesItem(page, "See what changed")).click();
  const compare = page.getByRole("dialog", { name: "Your draft beside what recipients get now" });
  await expect(
    compare.getByRole("region", { name: "Live now" }).frameLocator("iframe").getByText("Hi Ada"),
  ).toBeVisible();
  await expect(compare).toContainText("A subject nobody wanted");
  await compare.getByRole("button", { name: "Done" }).click();

  await (await changesItem(page, "Go back to the live version")).click();
  const dialog = page.getByRole("dialog", { name: "Go back to the live version?" });
  await expect(dialog).toContainText("1 unpublished change to Booking confirmed");
  // No Brand change waits, so nothing says it isn't undone.
  await expect(dialog).not.toContainText("Brand");
  await dialog.getByRole("button", { name: "Keep them" }).click();
  await expect(subject).toHaveText("A subject nobody wanted");

  await (await changesItem(page, "Go back to the live version")).click();
  await expect(dialog).toContainText("You'll lose: 1 text edit.");
  await dialog.getByRole("button", { name: "Go back to the live version" }).click();
  await expect(subject).toHaveText("Your booking");
  await expect(pageState(page)).toHaveText("Live");
  const toast = page.getByRole("status").filter({ hasText: "Back to the live version" });
  await expect(toast).toBeVisible();

  // Undo writes the dropped draft back.
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(subject).toHaveText("A subject nobody wanted");
  await expect(header).toContainText(WAITING);
});

test("Publish on an email takes the Brand along the first time, never the other emails (docs/adr/0074)", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const workspaceId = owner.workspaces.Acme!;
  const cancelled = "/v1/templates/booking.cancelled";
  await asPerson(owner, workspaceId, "PUT", cancelled, { schema: booking.schema, sample: {} });
  for (const [slot, value] of Object.entries({ subject: "Cancelled", body: "<p>Sorry</p>" })) {
    await asPerson(owner, workspaceId, "PUT", `${cancelled}/slots/${slot}/en-US`, { value });
  }
  await signIn(page, owner);
  await publish(page);
  const header = page.getByRole("banner");

  await openTemplate(page, "booking.cancelled");
  await page.getByLabel("Subject", { exact: true }).fill("Cancelled, sorry");
  await expect(header.getByText("Saved", { exact: true })).toBeVisible();
  await goTo(page, "Theme");
  await page.getByLabel("Sender name", { exact: true }).fill("Acme Ltd");
  await expect(header.getByText("Saved", { exact: true })).toBeVisible();
  // The Brand's own count, and its Publish says it isn't live yet.
  await expect(pageState(page)).toHaveText("1 change not live yet");
  await expect(page.getByRole("main")).toContainText("Not live yet ·");
  await openTemplate(page, "booking.confirmed");
  await page.getByLabel("Subject", { exact: true }).fill("Booked!");
  await expect(header.getByText("Saved", { exact: true })).toBeVisible();
  // The header counts what its Publish takes: this email's change, and the first Brand with it.
  await expect(pageState(page)).toHaveText("2 changes not live yet");

  const dialog = await openEmailPublish(page, "Booking confirmed");
  // The Brand was never published: it goes with this email, and the review says so.
  await expect(dialog.getByRole("region", { name: "What goes live" })).toContainText(
    "Subject changed · Brand: sender",
  );
  await expect(dialog).toContainText(
    "Publishes Booking confirmed and your Brand, which every live email uses.",
  );
  await seeWhatChanged(dialog);
  await expect(dialog).toContainText("Booked!");
  await expect(dialog).not.toContainText("Cancelled, sorry");
  await expect(dialog).toContainText("Acme Ltd");
  await dialog.getByRole("button", { name: "Publish Booking confirmed" }).click();
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText(
    "Booking confirmed is live",
  );
  await expect(pageState(page)).toHaveText("Live");

  // The other email still waits on its own page; the Brand went live with this one.
  await goTo(page, "Emails");
  await expect(
    page.getByRole("main").getByRole("link", { name: /^Booking cancelled/ }),
  ).toContainText("Unpublished changes");
  await goTo(page, "Theme");
  await expect(pageState(page)).toHaveText("Brand is live");
});

test("the Emails page says what waits on each row, with no line about the Workspace", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  const workspace = person.workspaces.Acme!;
  await signIn(page, person);
  await publish(page);
  await asPerson(person, workspace, "PUT", "/v1/theme/primaryColor", { value: "#336699" });
  await asPerson(person, workspace, "PUT", "/v1/templates/booking.confirmed/slots/subject/en-US", {
    value: "Your stay",
  });
  await page.goto(`/w/${workspace}`);
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: /^Booking confirmed/ })).toContainText(
    "Unpublished changes",
  );
  await expect(main).not.toContainText("Some changes aren't live yet");
  await expect(main).not.toContainText("Brand change waiting");
  // The header says nothing on Emails: each page says its own.
  await expect(pageState(page)).toHaveCount(0);
});
