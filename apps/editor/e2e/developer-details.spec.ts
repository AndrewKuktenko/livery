import { expect, test, type Page } from "@playwright/test";
import { asPerson, publish, publishButton, seedPerson, signIn } from "./seed.ts";
import {
  changesItem,
  developerSwitch,
  mouseClick,
  fieldMenu,
  goTo,
  openTemplateNamed,
  pageState,
  showDeveloperDetails,
  seeWhatChanged,
} from "./ui.ts";

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

const welcome = {
  template: "guest.welcome",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Welcome", body: "<p>Hello</p>" },
};

function nav(page: Page) {
  return page.getByRole("navigation", { name: "Main" });
}

test("developer details are off by default; on, Keys, Developer and code names show, for that person, switched only from the You menu", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  const workspaceId = person.workspaces.Acme!;

  // Off: Brand, and no Layout code, either way.
  await expect(nav(page).getByRole("link", { name: "Brand" })).toBeVisible();
  await expect(nav(page).getByRole("link", { name: /^Layout code/ })).toHaveCount(0);
  await expect(nav(page).getByRole("link", { name: /^Theme/ })).toHaveCount(0);
  // The Emails page links the docs only for developers.
  const main = page.getByRole("main");
  await expect(main).toContainText(
    "Design your emails here. Publish one to make its changes live.",
  );
  await expect(main.getByRole("link", { name: /docs for livery push/ })).toHaveCount(0);
  // Settings has a manager's three tabs; Keys and Developer are developers'.
  await goTo(page, "Settings");
  const settings = page.getByRole("navigation", { name: "Settings" });
  await expect(settings.getByRole("link")).toHaveText(["Fields", "People", "Sending"]);

  // A developer page works with it off, by its address, and says what it is; the switch isn't
  // on the page.
  await page.goto(`/w/${workspaceId}/assistants`);
  const banner = page.getByRole("note", { name: "Developer page" });
  await expect(banner).toBeVisible();
  await expect(page.getByRole("main").getByRole("switch")).toHaveCount(0);
  // The switch itself is in the menu under your email, not a row of its own.
  await expect(
    nav(page).getByRole("menuitemcheckbox", { name: "Show developer details" }),
  ).toBeHidden();
  await (await developerSwitch(page)).click();
  await expect(await developerSwitch(page)).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(banner).toHaveCount(0);

  // On: the developers' tabs; kept after a reload.
  await page.reload();
  await expect(settings.getByRole("link")).toHaveText([
    "Fields",
    "People",
    "Sending",
    "Keys",
    "Developer",
  ]);
  await goTo(page, "Emails");
  await expect(main.getByRole("link", { name: /docs for livery push/ })).toBeVisible();
  // Advanced has the time zone, and no second switch.
  await goTo(page, "Advanced");
  await expect(page.getByRole("heading", { name: "Advanced", level: 1 })).toBeVisible();
  await expect(page.getByRole("main").getByRole("switch")).toHaveCount(0);
  await (await developerSwitch(page)).click();
  await page.keyboard.press("Escape");
  // Off again on a developers' page: on to Details, and the developers' tabs go.
  await expect(page).toHaveURL(/\/details$/);
  await expect(settings.getByRole("link")).toHaveText(["Fields", "People", "Sending"]);
});

test("with an app sending the emails, Settings lists Keys for a Manager, saying why", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  const workspaceId = person.workspaces.Acme!;
  await asPerson(person, workspaceId, "PATCH", "/v1/sending", { method: "app" });
  await signIn(page, person);
  await goTo(page, "Settings");
  const settings = page.getByRole("navigation", { name: "Settings" });
  await expect(settings.getByRole("link")).toHaveText(["Fields", "People", "Sending", "Keys"]);
  await mouseClick(page, settings.getByRole("link", { name: "Keys" }));
  await expect(page.getByRole("main")).toContainText(
    "Your app sends this workspace's emails, so it needs a key for sending from your app",
  );
});

test("Brand is the one page for the look: no Theme-versus-Layout sentence, and no code", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await goTo(page, "Theme");
  await expect(page.getByRole("heading", { level: 1, name: "Brand" })).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText("Layout is where");
  await expect(page.getByRole("main")).not.toContainText("{{");
  await expect(page.getByRole("main")).toContainText(
    "logo, colours, font and who your emails are from",
  );

  // A Template has no code names with developer details off.
  await openTemplateNamed(page, "booking.confirmed");
  // Email settings are developers' (its key, who may publish it, more Slots).
  await expect(page.getByText("Email settings")).toHaveCount(0);
  await expect(page.getByText("Name in your code")).toHaveCount(0);
  await showDeveloperDetails(page);
  await page.getByText("Email settings").click();
  await expect(page.getByText("Name in your code", { exact: true })).toBeVisible();
  await expect(page.getByText("Add a Slot", { exact: true })).toBeVisible();
});

test("Restore the live value puts one field back, and the header says the email is live", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await publish(page);
  await openTemplateNamed(page, "booking.confirmed");
  const header = page.getByRole("banner");
  await expect(pageState(page)).toHaveText("Live");

  const subject = page.getByRole("textbox", { name: "Subject", exact: true });
  await subject.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" is confirmed");
  await expect(header.getByText("Saved", { exact: true })).toBeVisible();
  await expect(pageState(page)).toHaveText("1 change not live yet");

  const menu = await fieldMenu(page, "the subject text");
  const restore = menu.getByRole("menuitem", { name: /^Restore the live value/ });
  await expect(restore).toContainText("Live: Your booking");
  await restore.click();
  await expect(subject).toHaveText("Your booking");
  await expect(pageState(page)).toHaveText("Live");
});

test("the header says only this email's changes, not the other emails'", async ({ page }) => {
  const person = await seedPerson({ Acme: booking });
  // A second Template in the same Workspace.
  const workspace = person.workspaces.Acme!;
  await asPerson(person, workspace, "PUT", `/v1/templates/${welcome.template}`, {
    schema: welcome.schema,
    sample: welcome.sample,
  });
  for (const [slot, value] of Object.entries(welcome.slots)) {
    await asPerson(
      person,
      workspace,
      "PUT",
      `/v1/templates/${welcome.template}/slots/${slot}/en-US`,
      {
        value,
      },
    );
  }
  await signIn(page, person);
  await publish(page);
  await asPerson(
    person,
    workspace,
    "PUT",
    `/v1/templates/${welcome.template}/slots/subject/en-US`,
    {
      value: "Welcome aboard",
    },
  );

  await openTemplateNamed(page, "booking.confirmed");
  await expect(pageState(page)).toHaveText("Live");
  await expect(page.getByRole("banner")).not.toContainText("Guest welcome");
  // The Emails list says which one waits, on its row; the header says nothing there.
  await goTo(page, "Emails");
  await expect(pageState(page)).toHaveCount(0);
  const list = page.getByRole("main").getByRole("list");
  await expect(list.getByRole("link", { name: /^Guest welcome/ })).toContainText(
    "Unpublished changes",
  );
  await expect(list.getByRole("link", { name: /^Booking confirmed/ })).toContainText("Live");
  await openTemplateNamed(page, "guest.welcome");
  await expect(pageState(page)).toHaveText("1 change not live yet");
});

test("a text body opens in the designer, and opening it stores nothing", async ({ page }) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await publish(page);
  await openTemplateNamed(page, "booking.confirmed");
  const designer = page.getByRole("region", { name: "Email designer" });
  await expect(designer).toBeVisible();
  // The designer is the only editor: no choice of a text body.
  await expect(page.getByRole("radiogroup", { name: "Body editor" })).toHaveCount(0);
  // Nothing is stored by opening it.
  await expect(pageState(page)).toHaveText("Live");
});

test("typing in a text body that opens in the Visual designer is one change, said as what was typed; undoing it is none", async ({
  page,
}) => {
  const person = await seedPerson({
    Acme: { ...booking, slots: { ...booking.slots, body: "<p>Hello there</p>" } },
  });
  const workspace = person.workspaces.Acme!;
  await asPerson(person, workspace, "PUT", "/v1/templates/booking.confirmed/slots/body/fr", {
    value: "<p>Bonjour</p>",
  });
  await signIn(page, person);
  await publish(page);
  await openTemplateNamed(page, "booking.confirmed");
  const designer = page.getByRole("region", { name: "Email designer" });
  const canvas = designer.getByRole("list", { name: "Email", exact: true });
  await canvas.getByRole("button", { name: 'Text "Hello there"', exact: true }).first().click();
  const editor = canvas.getByRole("textbox", { name: "Text", exact: true });
  await expect(editor).toBeFocused();
  await editor.getByText("Hello there").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" and welcome");
  await expect(editor).toContainText("Hello there and welcome");
  const header = page.getByRole("banner");
  await expect(header.getByText("Saved", { exact: true })).toBeVisible();
  // The text, and the logo and footer the design adds to what's live (ADR 0049).
  await expect(pageState(page)).toHaveText("3 changes not live yet");
  await expect(await changesItem(page, "See what changed")).toContainText("3 changes not live yet");
  await page.keyboard.press("Escape");

  await publishButton(page).click();
  const review = page.getByRole("dialog", { name: "Publish Booking confirmed?" });
  await expect(review).toContainText("3 blocks changed");
  await seeWhatChanged(review);
  // What recipients will see differently, not that the body moved to the designer.
  await expect(review).toContainText('Booking confirmed: Added "and welcome" to the main text');
  await expect(review).toContainText("Booking confirmed: Added the logo");
  await expect(review).toContainText("Questions? Just reply to this email.");
  await expect(review).not.toContainText("Visual designer");
  await expect(review).not.toContainText("Text of");
  await review.getByRole("button", { name: "Cancel" }).click();

  // Undone, the design is the live text again: nothing to publish.
  const toolbar = designer.getByRole("toolbar", { name: "Designer" });
  await toolbar.getByRole("button", { name: "Undo" }).click();
  await expect(editor).toHaveText("Hello there");
  await expect(pageState(page)).toHaveText("Live");
  await expect(publishButton(page)).toBeDisabled();
});

test("a switch to the designer with an image, a button and bold text is three changes, each said as done", async ({
  page,
}) => {
  const person = await seedPerson({
    Acme: { ...booking, slots: { ...booking.slots, body: "<p>Hello there</p>" } },
  });
  const workspace = person.workspaces.Acme!;
  await signIn(page, person);
  // Live before the design below is drafted, so the publish can't take it.
  expect(await publish(page)).toContain("Published Version 1");
  const put = (path: string, body: unknown) =>
    asPerson(person, workspace, "PUT", `/v1/templates/booking.confirmed/${path}`, body);
  await put("body-design", {
    design: {
      version: 1,
      elements: [
        { id: "el_main", type: "text" },
        { id: "el_pic", type: "image", src: "https://example.com/hotel.png" },
        { id: "el_cta", type: "button", url: "https://example.com" },
      ],
    },
  });
  await put("slots/el_main.text/en-US", { value: "<p><strong>Hello there</strong></p>" });
  await put("slots/el_cta.label/en-US", { value: "Explore the hotel" });

  await openTemplateNamed(page, "booking.confirmed");
  await expect(pageState(page)).toHaveText("3 changes not live yet");
  await (await changesItem(page, "See what changed")).click();
  const compare = page.getByRole("dialog", { name: "Your draft beside what recipients get now" });
  await expect(compare).toContainText('Booking confirmed: Made "Hello there" bold');
  await expect(compare).toContainText("Booking confirmed: Added an image");
  await expect(compare).toContainText('Booking confirmed: Added a button "Explore the hotel"');
  await expect(compare).not.toContainText("Visual designer");
  await compare.getByRole("button", { name: "Done" }).click();

  // With developer details on, the switch itself is said too.
  await showDeveloperDetails(page);
  await (await changesItem(page, "See what changed")).click();
  await expect(
    page.getByRole("dialog", { name: "Your draft beside what recipients get now" }),
  ).toContainText("with the switch to the designer");
});
