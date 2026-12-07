import { randomUUID } from "node:crypto";
import { expect, test, type Page, type Route } from "@playwright/test";
import { asPerson, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import {
  changesItem,
  goTo,
  mouseClick,
  openFromEmailMenu,
  openTemplateNamed,
  showDeveloperDetails,
  switcher,
  switchTo,
} from "./ui.ts";

/**
 * No edit lands where it no longer belongs, and nothing outlives its owner (the final review's
 * T4-T7, S1-S4, I1 and I5): an edit on its way when an email goes back or is deleted, a retry
 * after signing out, switches toggled together, a check answered after Stop, a provider's key
 * typed for another provider, names and settings left by the last page or person, and the lists
 * a Details save used to flatten. Driven with the real mouse and keyboard.
 */

test.use({ viewport: { width: 1280, height: 860 } });

const welcome = {
  template: "welcome",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Welcome aboard", body: "<p>Hi {{ firstName }}</p>" },
};

const failing = (route: Route) =>
  route.fulfill({
    status: 500,
    contentType: "application/json",
    body: JSON.stringify({ error: { code: "internal", message: "Internal error" } }),
  });

/** The draft of one of Welcome's Slots. */
async function draftSlot(owner: SeededPerson, slot: string): Promise<string | undefined> {
  const response = await asPerson(
    owner,
    owner.workspaces.Acme!,
    "GET",
    "/v1/templates/welcome/slots",
  );
  const slots = (await response.json()) as {
    locales: Record<string, Record<string, { value: string }>>;
  };
  return slots.locales["en-US"]?.[slot]?.value;
}

const subject = (page: Page) => page.getByRole("textbox", { name: "Subject", exact: true });

test("an edit still on its way when the email goes back lands before it, not over it", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  const workspaceId = owner.workspaces.Acme!;
  await asPerson(owner, workspaceId, "POST", "/v1/publish", {});
  await asPerson(owner, workspaceId, "PUT", "/v1/templates/welcome/slots/subject/en-US", {
    value: "Welcome, friend",
  });
  await asPerson(owner, workspaceId, "POST", "/v1/publish", {});
  await signIn(page, owner);
  await openTemplateNamed(page, "welcome");
  await page.waitForLoadState("networkidle");

  // The subject's save is slow on its way: going back waits for it.
  await page.route("**/v1/templates/welcome/slots/subject/en-US", async (route) => {
    if (route.request().method() === "PUT") await new Promise((done) => setTimeout(done, 2500));
    return route.fallback();
  });
  await mouseClick(page, subject(page));
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Typed, then gone back over");
  await mouseClick(page, await changesItem(page, "History"));
  const history = page.getByRole("dialog", { name: "Welcome: history" });
  const entries = history.getByRole("listitem");
  await mouseClick(page, entries.last().getByRole("button", { name: "Go back" }));
  await mouseClick(
    page,
    page
      .getByRole("dialog", { name: /^Go back to how Welcome was on/ })
      .getByRole("button", { name: "Go back", exact: true }),
  );
  await expect(history.getByRole("status")).toContainText("Welcome is back to how it was", {
    timeout: 10_000,
  });

  // Well after the slow save would have landed: the draft is the version gone back to.
  await page.waitForTimeout(3000);
  expect(await draftSlot(owner, "subject")).toBe("Welcome aboard");
});

test("deleting an email drops its edit that couldn't be saved: nothing is left 'Not saved'", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  const workspaceId = owner.workspaces.Acme!;
  await asPerson(owner, workspaceId, "PUT", "/v1/templates/notes", {
    schema: { type: "object", properties: {} },
    sample: {},
    source: "editor",
    name: "Notes",
    starter: "blank",
  });
  await signIn(page, owner);
  await openTemplateNamed(page, "notes");
  await page.waitForLoadState("networkidle");

  await page.route("**/v1/templates/notes/slots/**", (route) =>
    route.request().method() === "PUT" ? failing(route) : route.fallback(),
  );
  await mouseClick(page, subject(page));
  await page.keyboard.type("Never saved");
  await expect(
    page.getByRole("alert").filter({ hasText: /Not saved|Couldn't save/ }),
  ).toBeVisible();

  await mouseClick(page, await changesItem(page, "Delete email"));
  const confirm = page.getByRole("dialog", { name: "Delete “Notes”?" });
  await mouseClick(page, confirm.getByRole("button", { name: "Delete email" }));
  await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}/?$`));
  await page.unroute("**/v1/templates/notes/slots/**");

  // Back on Emails, nothing waits to be saved, and nothing holds Publish back.
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: /Not saved|Couldn't save/ })).toHaveCount(
    0,
  );
  await page.waitForTimeout(3000);
  await expect(page.getByRole("alert").filter({ hasText: /Not saved|Couldn't save/ })).toHaveCount(
    0,
  );
});

/** The Workspace's stored sender name. */
async function senderName(owner: SeededPerson): Promise<string> {
  const response = await asPerson(owner, owner.workspaces.Acme!, "GET", "/v1/theme");
  const theme = (await response.json()) as { fields: { senderName: { value: string } } };
  return theme.fields.senderName.value;
}

test("an edit left unsaved at sign-out is never sent later, under whoever signs in next", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  await signIn(page, owner);
  await goTo(page, "Theme");
  const field = page.getByLabel("Sender name", { exact: true });
  await expect(field).toBeVisible();

  await page.route("**/v1/theme/senderName", (route) =>
    route.request().method() === "PUT" ? failing(route) : route.fallback(),
  );
  await field.fill("Left behind");
  await expect(
    page.getByRole("alert").filter({ hasText: /Not saved|Couldn't save/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await mouseClick(page, page.getByRole("button", { name: "Sign out anyway" }));
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await page.unroute("**/v1/theme/senderName");

  // Signed in again, in this same tab: the old edit's retries (2, 4, 8 s…) never fire.
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password", { exact: true }).fill(owner.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await page.waitForTimeout(11_000);
  expect(await senderName(owner)).not.toBe("Left behind");
});

test("two switches toggled together each keep what was chosen, when one of them fails", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  await signIn(page, owner);
  await page.goto("/notifications");
  const requests = page.getByRole("switch", { name: "Requests to publish" });
  const live = page.getByRole("switch", { name: "Your changes go live" });
  await expect(requests).toHaveAttribute("aria-checked", "true");
  // The switches take a click once the settings are in.
  await expect(live).toBeEnabled();

  // The first save is slow, then fails; the second is saved meanwhile.
  let first = true;
  await page.route("**/v1/notification-settings", async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    if (!first) return route.fallback();
    first = false;
    await new Promise((done) => setTimeout(done, 1000));
    return failing(route);
  });
  await mouseClick(page, requests);
  await mouseClick(page, live);
  await expect(page.getByRole("alert")).toContainText("Couldn't save that");
  await expect(requests).toHaveAttribute("aria-checked", "true");
  await expect(live).toHaveAttribute("aria-checked", "false");
  await page.reload();
  await expect(live).toHaveAttribute("aria-checked", "false");
  await expect(requests).toHaveAttribute("aria-checked", "true");
});

test("a check on its way when the domain is stopped doesn't bring it back", async ({ page }) => {
  const owner = await seedPerson({ Acme: welcome });
  const workspaceId = owner.workspaces.Acme!;
  const domain = `stop-${randomUUID().slice(0, 6)}.example`;
  await asPerson(owner, workspaceId, "PUT", "/v1/sending/domain", {
    fromAddress: `hello@${domain}`,
  });
  await signIn(page, owner);
  await page.goto(`/w/${workspaceId}/sending/domain`);
  const status = page.getByRole("region", { name: `${domain} status` });
  await expect(status).toContainText(`Waiting for ${domain}'s records`);

  // The check reaches the API before Stop does, and its answer is slow to come back.
  await page.route("**/v1/sending/domain/check", async (route) => {
    const answer = await route.fetch();
    await new Promise((done) => setTimeout(done, 1500));
    return route.fulfill({ response: answer });
  });
  await mouseClick(page, page.getByRole("button", { name: "Check now" }));
  await mouseClick(page, status.getByRole("button", { name: `More for ${domain}` }));
  await mouseClick(page, page.getByRole("menuitem", { name: /^Stop using this domain/ }));
  await expect(page.getByRole("form", { name: "Use your own domain" })).toBeVisible();
  // The check answers after Stop: the page stays as Stop left it.
  await page.waitForTimeout(2500);
  await expect(page.getByRole("form", { name: "Use your own domain" })).toBeVisible();
  await expect(status).toHaveCount(0);
});

test("a key typed for one provider isn't saved as another's when the choice changes back", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  const workspaceId = owner.workspaces.Acme!;
  await asPerson(owner, workspaceId, "PUT", "/v1/sending/connection", {
    provider: "resend",
    apiKey: "re_original_key_1111",
  });
  await signIn(page, owner);
  await goTo(page, "Sending");
  await mouseClick(
    page,
    page.getByRole("group", { name: /^Same as / }).getByRole("button", { name: "Change" }),
  );
  const card = page.getByRole("group", { name: "Resend connection" });
  await mouseClick(page, card.getByRole("button", { name: "More for Resend" }));
  await mouseClick(page, page.getByRole("menuitem", { name: /^Change/ }));
  const form = page.getByRole("form", { name: "Connect your email provider" });
  await mouseClick(page, form.getByText("Mailgun", { exact: true }));
  await form.getByRole("textbox", { name: "Sending domain", exact: true }).fill("mg.acme.example");
  await form.getByLabel("API key", { exact: true }).fill("key-mailgun-9999");
  await mouseClick(page, form.getByText("Resend", { exact: true }));
  await expect(form.getByLabel("API key", { exact: true })).toHaveValue("");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).toBeHidden();

  const response = await asPerson(owner, workspaceId, "GET", "/v1/sending");
  const { connection } = (await response.json()) as {
    connection: { provider: string; secretEnding: string };
  };
  expect(connection).toMatchObject({ provider: "resend", secretEnding: "1111" });
});

test("saving Details keeps the email's lists as lists", async ({ page }) => {
  const owner = await seedPerson({ Acme: welcome });
  const workspaceId = owner.workspaces.Acme!;
  const nights = {
    type: "array",
    title: "Nights",
    items: { type: "object", properties: { date: { type: "string" } } },
  };
  await asPerson(owner, workspaceId, "PUT", "/v1/templates/stay", {
    schema: {
      type: "object",
      properties: { firstName: { type: "string", title: "First name" }, nights },
    },
    sample: { firstName: "Ada", nights: [{ date: "2026-01-01" }] },
    source: "editor",
    name: "Stay",
  });
  await signIn(page, owner);
  await openTemplateNamed(page, "stay");

  const details = await openFromEmailMenu(page, "Fields");
  // The list isn't a field to type an example for: only First name is here.
  await expect(details.getByRole("textbox", { name: "Name" })).toHaveCount(1);
  await details.getByLabel("Example").fill("Grace");
  await mouseClick(page, details.getByRole("button", { name: "Save fields" }));
  await expect(details).toBeHidden();

  const response = await asPerson(owner, workspaceId, "GET", "/v1/templates/stay");
  const saved = (await response.json()) as {
    schema: { properties: Record<string, unknown> };
    sample: Record<string, unknown>;
  };
  expect(saved.schema.properties.nights).toEqual(nights);
  expect(saved.sample).toEqual({ firstName: "Grace", nights: [{ date: "2026-01-01" }] });
});

test("a detail's name from one email isn't the name it has elsewhere", async ({ page }) => {
  const owner = await seedPerson({
    Acme: {
      ...welcome,
      schema: {
        type: "object",
        properties: { firstName: { type: "string", title: "Guest's first name" } },
      },
    },
  });
  const workspaceId = owner.workspaces.Acme!;
  const made = await asPerson(owner, workspaceId, "POST", "/v1/sections", {
    name: "Greeting",
    content: {
      design: { version: 1, elements: [{ id: "el_greet", type: "text" }] },
      texts: { "el_greet.text": { "en-US": "<p>Hello {{ firstName }}</p>" } },
    },
  });
  const { id } = (await made.json()) as { id: string };
  await signIn(page, owner);
  await openTemplateNamed(page, "welcome");
  await expect(page.getByRole("region", { name: "Email designer" })).toBeVisible();

  // To the section's own page, in this tab: it isn't Welcome's, so it calls the detail by its key.
  await page.evaluate((path) => {
    history.pushState({}, "", path);
    dispatchEvent(new PopStateEvent("popstate"));
  }, `/w/${workspaceId}/sections/${id}`);
  const body = page.getByRole("list", { name: "Email", exact: true });
  await expect(
    body.getByRole("button", { name: 'Text "Hello First name"', exact: true }),
  ).toBeVisible();
});

test("the Account area uses the signed-in person's own developer details setting", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: welcome });
  const listed = await asPerson(person, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  await signIn(page, person);
  await showDeveloperDetails(page);

  // Opened straight from its address: their own choice holds there too.
  await page.goto(`/a/${accounts[0]!.accountId}`);
  const nav = page.getByRole("navigation", { name: "Account" });
  await expect(nav.getByRole("link", { name: /^Workspaces/ })).toBeVisible();
  await expect(nav.getByRole("link", { name: /^Keys/ })).toBeVisible();

  // Signed out, the next person in this tab doesn't get it.
  await page.getByRole("button", { name: "Sign out" }).click();
  const next = await seedPerson({ Alpha: welcome, Beta: welcome });
  await page.getByLabel("Email").fill(next.email);
  await page.getByLabel("Password", { exact: true }).fill(next.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await switchTo(page, "Op", true);
  await expect(nav.getByRole("link", { name: /^Workspaces/ })).toBeVisible();
  await expect(nav.getByRole("link", { name: /^Keys/ })).toHaveCount(0);
});

test("sign-in returns each person to the workspace they used last, not the browser's last", async ({
  page,
}) => {
  const person = await seedPerson({ Alpha: welcome, Beta: welcome });
  // The browser's last (someone else, who closed it without signing out) was Alpha; theirs, Beta.
  await page.addInitScript(
    ([alpha, beta, email]) => {
      localStorage.setItem("livery.lastWorkspace", alpha!);
      localStorage.setItem(`livery.lastWorkspace:${email!}`, beta!);
    },
    [person.workspaces.Alpha, person.workspaces.Beta, person.email],
  );
  await page.goto("/");
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password", { exact: true }).fill(person.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(switcher(page)).toHaveAccessibleName("Workspace: Beta. Switch");
});
