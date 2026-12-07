import { WORKSPACE_HEADER } from "@livery/contract";
import { expect, test } from "@playwright/test";
import { apiUrl, publish, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import {
  changesItem,
  goTo,
  openTemplateNamed,
  pageState,
  showDeveloperDetails,
  tab,
  WAITING,
} from "./ui.ts";

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

/** The seeded person's API calls in their Workspace, signed in or with a CLI key. */
async function workspaceApi(person: SeededPerson, workspace: string) {
  const { cookie } = person;
  const workspaceId = person.workspaces[workspace]!;
  const send = async (method: string, path: string, body?: unknown, key?: string) => {
    const response = await fetch(new URL(path, apiUrl), {
      method,
      headers: {
        "content-type": "application/json",
        origin: apiUrl,
        ...(key ? { authorization: `Bearer ${key}` } : { cookie, [WORKSPACE_HEADER]: workspaceId }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    expect(response.ok, `${method} ${path}: ${await response.clone().text()}`).toBe(true);
    return response;
  };
  return {
    send,
    async createCliKey(name: string): Promise<string> {
      const response = await send("POST", "/v1/keys", { kind: "developer", name });
      return ((await response.json()) as { key: string }).key;
    },
  };
}

test("an operator audits each Version's author, time and diff, and rolls back after confirming", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  const acme = await workspaceApi(person, "Acme");
  await signIn(page, person);

  // Version 1, published in the editor by the signed-in operator.
  expect(await publish(page)).toContain("Published Version 1");

  // Version 2, published by an agent through the operator's CLI key, which the Workspace allows.
  await acme.send("PATCH", "/v1/settings", { agentsMayPublish: true });
  const agentKey = await acme.createCliKey("claude-agent");
  const body = "/v1/templates/booking.confirmed/slots/body/en-US";
  await acme.send("PUT", body, { value: "<p>Bye {{ firstName }}</p>" }, agentKey);
  await acme.send("POST", "/v1/publish", undefined, agentKey);

  await goTo(page, "Versions");
  await expect(page.getByRole("heading", { name: "Versions" })).toBeVisible();

  const second = page.getByRole("article", { name: "Version 2" });
  await expect(second).toContainText("Op, using key claude-agent");
  await expect(second).toContainText("using key claude-agent");
  await expect(second.locator("time")).toBeVisible();
  // Each change shows the value before and after.
  const changed = second.getByRole("list", { name: "Changed" }).getByRole("listitem");
  // Named as the editor names it, never by its path, which is the words' tooltip for
  // developers.
  await expect(changed).toContainText("Booking confirmed: Main text");
  await expect(changed).not.toHaveAccessibleName(/templates\//);
  const words = changed.getByText("Booking confirmed: Main text");
  await expect(words).not.toHaveAttribute("title");
  await showDeveloperDetails(page);
  await expect(words).toHaveAttribute("title", "templates/booking.confirmed/slots/body/en-US");
  await showDeveloperDetails(page, false);
  await expect(changed.getByRole("term")).toHaveText(["Before", "After"]);
  // Text changes read as text, variables as the editor's chips: the markup is left out.
  await expect(changed.getByRole("definition")).toHaveText(["Hi Ada", "Bye Ada"]);
  await expect(second).toContainText("Live now");
  await expect(second.getByRole("button", { name: /Roll back/ })).toHaveCount(0);

  const first = page.getByRole("article", { name: "Version 1" });
  await expect(first).toContainText("Op (you)");
  // The first Version is the initial setup, folded; it lists its changes on demand.
  await expect(first).toContainText(/Initial setup \(\d+ changes?\)/);
  await expect(first.getByRole("list", { name: "Added" })).toHaveCount(0);
  await first.getByRole("button", { name: "Show changes" }).click();
  const subject = first
    .getByRole("list", { name: "Added" })
    .getByRole("listitem")
    .filter({ hasText: "Booking confirmed: Subject" });
  // An added path has only a value after.
  await expect(subject.getByRole("term")).toHaveText(["After"]);
  await expect(subject.getByRole("definition")).toHaveText("Your booking");

  // Cancelling the confirmation changes nothing.
  await first.getByRole("button", { name: "Roll back everything to Version 1" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Roll back to Version 1?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByRole("article", { name: "Version 3" })).toHaveCount(0);

  await first.getByRole("button", { name: "Roll back everything to Version 1" }).click();
  await confirm.getByRole("button", { name: "Roll back" }).click();
  const third = page.getByRole("article", { name: "Version 3" });
  await expect(third).toContainText("Rolled back to Version 1");
  await expect(third).toContainText("Op (you)");
  await expect(third).toContainText("Live now");

  // The published bundle is Version 1's content again.
  const manifest = (await (await acme.send("GET", "/v1/bundle")).json()) as { version: number };
  expect(manifest.version).toBe(3);
});

test("the alerts view says what each SDK failure means, links to the Template, and filters", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  const acme = await workspaceApi(person, "Acme");
  const event = { template: "booking.confirmed", version: 1, count: 3 };
  await acme.send("POST", "/v1/alerts", {
    events: [
      { ...event, errorClass: "RenderLimitError" },
      { ...event, template: "booking.cancelled", errorClass: "MissingEntryError", count: 1 },
      { ...event, template: "welcome", errorClass: "NoBundleError", count: 5 },
    ],
  });
  await signIn(page, person);

  await showDeveloperDetails(page);
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: /^Settings/ })
    .click();
  // Three new since this browser last looked, beside Developer and beside Alerts under it.
  await expect(tab(page, "Developer")).toContainText("3");
  await tab(page, "Developer").click();
  await expect(tab(page, "Alerts")).toContainText("3");
  await tab(page, "Alerts").click();
  // What it says is for anyone: in words, with developer details off.
  await showDeveloperDetails(page, false);
  const list = page.getByRole("list", { name: "Alerts" });
  await expect(list.getByRole("listitem")).toHaveCount(3);

  // In plain words: the Template's name, what happened, no error codes.
  const limit = list.getByRole("listitem").filter({ hasText: "too much work" });
  await expect(limit).toContainText("Booking confirmed");
  await expect(list).not.toContainText("RenderLimitError");
  await expect(page.getByRole("main")).not.toContainText("SDK");
  await expect(limit).toContainText("3 times");
  await expect(limit.locator("time")).toBeVisible();
  await expect(
    list.getByRole("listitem").filter({ hasText: "couldn't load your published emails" }),
  ).toContainText("Welcome");
  // An email the Workspace doesn't have is named, with no link to it.
  const missing = list.getByRole("listitem").filter({ hasText: "isn't published" });
  await expect(missing).toContainText("Booking cancelled");
  await expect(missing.getByRole("link")).toHaveCount(0);

  await page.getByLabel("Email", { exact: true }).selectOption({ label: "Welcome" });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list).toContainText("couldn't load your published emails");

  // The Template's link opens it.
  await page.getByLabel("Email", { exact: true }).selectOption({ label: "Every email" });
  await limit.getByRole("link", { name: "Booking confirmed" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Booking confirmed" })).toBeVisible();
  // Seen: nothing new beside Alerts any more.
  await showDeveloperDetails(page);
  await goTo(page, "Versions");
  await expect(tab(page, "Developer")).not.toContainText("3");
  await expect(tab(page, "Alerts")).not.toContainText("3");
});

test("rolling back resets the drafts too unless told not to, so the next Publish has nothing to bring back", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  const acme = await workspaceApi(person, "Acme");
  await acme.send("POST", "/v1/publish");
  await acme.send("PUT", "/v1/templates/booking.confirmed/slots/body/en-US", {
    value: "<p>Broken {{ firstName }}</p>",
  });
  await acme.send("POST", "/v1/publish");
  await signIn(page, person);
  await goTo(page, "Versions");

  await page.getByRole("button", { name: "Roll back everything to Version 1" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Roll back to Version 1?" });
  const reset = confirm.getByRole("checkbox", { name: "Also reset drafts to Version 1" });
  await expect(reset).toBeChecked();
  await reset.uncheck();
  await expect(confirm).toContainText("the next publish puts them live again");
  await reset.check();
  await confirm.getByRole("button", { name: "Roll back" }).click();

  await expect(page.getByRole("article", { name: "Version 3" })).toContainText(
    "Rolled back to Version 1",
  );
  // The header names no Version, and the page publishes nothing itself.
  await expect(page.getByRole("banner")).not.toContainText(/Version \d/);
  await expect(page.getByRole("main").getByRole("button", { name: /^Publish/ })).toHaveCount(0);
});

test("one email is restored from an earlier Version as a draft, without publishing", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  const acme = await workspaceApi(person, "Acme");
  await signIn(page, person);
  expect(await publish(page)).toContain("Published Version 1");
  await acme.send("PUT", "/v1/templates/booking.confirmed/slots/body/en-US", {
    value: "<p>Bye {{ firstName }}</p>",
  });
  expect(await publish(page)).toContain("Published Version 2");

  await goTo(page, "Versions");
  const first = page.getByRole("article", { name: "Version 1" });
  await first.getByRole("button", { name: "Restore this email from Version 1" }).click();
  await expect(first.getByRole("status")).toContainText(
    "Booking confirmed is back to Version 1 as a draft. Publish to make it live.",
  );
  // A draft, not a publish: Version 2 is still live, and the email says so.
  await expect(page.getByRole("article", { name: "Version 3" })).toHaveCount(0);
  await openTemplateNamed(page, "booking.confirmed");
  await expect(page.getByRole("banner")).toContainText(WAITING);
  const slots = (await (
    await acme.send("GET", "/v1/templates/booking.confirmed/slots")
  ).json()) as { locales: Record<string, Record<string, { value: string }>> };
  expect(slots.locales["en-US"]?.body?.value).toBe("<p>Hi {{ firstName }}</p>");
});

test("an email's History says what's live and goes back to an earlier publish of it", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  const acme = await workspaceApi(person, "Acme");
  await signIn(page, person);
  expect(await publish(page)).toContain("Published Version 1");
  await acme.send("PUT", "/v1/templates/booking.confirmed/slots/body/en-US", {
    value: "<p>Bye {{ firstName }}</p>",
  });
  expect(await publish(page)).toContain("Published Version 2");

  await openTemplateNamed(page, "booking.confirmed");
  await (await changesItem(page, "History")).click();
  const history = page.getByRole("dialog", { name: "Booking confirmed: history" });
  const entries = history.getByRole("listitem");
  await expect(entries.first()).toContainText("Live now");
  await expect(entries.last()).toContainText("First published");
  await entries.last().getByRole("button", { name: "Go back" }).click();
  await page
    .getByRole("dialog", { name: /^Go back to how Booking confirmed was on/ })
    .getByRole("button", { name: "Go back", exact: true })
    .click();
  await expect(history.getByRole("status")).toContainText(
    "Booking confirmed is back to how it was",
  );
  // It's live again, as a new publish, and the draft went back with it.
  await expect(entries.first()).toContainText("Went back to an earlier version");
  await expect(pageState(page)).toHaveText("Live");
});

test("with developer details off, a Version names a Template's definition in words, with no JSON", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  expect(await publish(page)).toContain("Published Version 1");
  await goTo(page, "Versions");
  // Versions is a developers' tab; with the details off again, it still reads in words.
  await showDeveloperDetails(page, false);
  const first = page.getByRole("article", { name: "Version 1" });
  await first.getByRole("button", { name: "Show changes" }).click();
  await expect(first).toContainText("Booking confirmed: Fields it uses");
  await expect(first).not.toContainText("its data and sample");
  await expect(first).not.toContainText('{"');
});
