import { expect, test, type Page, type Route } from "@playwright/test";
import { asPerson, joinAs, publishButton, seedPerson, signIn, signInWithLink } from "./seed.ts";
import { goTo, mouseClick, openTemplateNamed, showDeveloperDetails } from "./ui.ts";

/**
 * A read that fails is said, with Try again, never shown as an empty list, a blank page, "Live"
 * or "Loading…" for good (the final review's F1-F13), and what can't be trusted isn't trusted
 * (I2, I3, P1 and the minor items): HTML that only reads like code saves, a mistyped link keeps
 * the page up, the phone preview scrolls, a Viewer never sees a form while their role loads, and
 * a logo from a plain-http site isn't loaded. Failures are made with the API's answer replaced.
 */

test.use({ viewport: { width: 1280, height: 860 } });

const welcome = {
  template: "welcome",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Welcome aboard", body: "<p>Hi {{ firstName }}</p>" },
};

const broken = (route: Route) =>
  route.fulfill({
    status: 500,
    contentType: "application/json",
    body: JSON.stringify({ error: { code: "internal", message: "Internal error" } }),
  });

/** Every GET of `path` (exactly) fails until the returned function is called. */
async function failReads(page: Page, path: string): Promise<() => Promise<void>> {
  const matching = (url: URL) => url.pathname === path;
  await page.route(matching, (route) =>
    route.request().method() === "GET" ? broken(route) : route.fallback(),
  );
  return () => page.unroute(matching);
}

test("an email whose list, or whose Brand, can't be read says so; one that isn't there says that", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  const workspaceId = owner.workspaces.Acme!;
  await signIn(page, owner);

  const fixed = await failReads(page, "/v1/templates");
  await page.goto(`/w/${workspaceId}/templates/welcome`);
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Couldn't load this email");
  await fixed();
  await page.getByRole("main").getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Welcome", level: 1 })).toBeVisible();

  const brandFixed = await failReads(page, "/v1/theme");
  await page.goto(`/w/${workspaceId}/templates/welcome`);
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "Couldn't load this email's text",
  );
  await brandFixed();

  await page.goto(`/w/${workspaceId}/templates/no.such.email`);
  await expect(page.getByRole("heading", { name: "This email isn't here" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("button", { name: "Publish" })).toHaveCount(0);

  // A link to a key with a "%" in it (encoded as %25), followed inside the editor, keeps the page up.
  await page.evaluate((path) => {
    history.pushState({}, "", path);
    dispatchEvent(new PopStateEvent("popstate"));
  }, `/w/${workspaceId}/templates/50%25off`);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "This email isn't here" })).toBeVisible();
});

test("Emails says when it can't read the emails, or which ones changed, never 'Live' for all", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  await signIn(page, owner);
  const main = page.getByRole("main");

  const draftsFixed = await failReads(page, "/v1/drafts");
  await page.reload();
  await expect(main.getByRole("link", { name: /^Welcome/ })).toBeVisible();
  await expect(main.getByRole("alert")).toContainText("Couldn't load which emails have changes");
  await expect(main.getByRole("link", { name: /^Welcome/ })).not.toContainText("Live");
  // Nor does its Publish say there's nothing to publish.
  await openTemplateNamed(page, "welcome");
  await expect(publishButton(page)).toHaveAttribute("title", /Couldn't read the changes/);
  await draftsFixed();

  const listFixed = await failReads(page, "/v1/templates");
  await goTo(page, "Emails");
  await page.reload();
  // Getting started says so too, above it: the list's own alert is the one below.
  const failed = main.getByRole("alert").filter({ hasText: "Couldn't load your emails" });
  await expect(failed).toBeVisible();
  await listFixed();
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(main.getByRole("link", { name: /^Welcome/ })).toBeVisible();
});

test("Send a test says when it can't read where tests can go, instead of an empty dialog", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  await signIn(page, owner);
  await openTemplateNamed(page, "welcome");
  await failReads(page, "/v1/test-addresses");
  await page.getByRole("main").getByRole("button", { name: "Send test" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Send a test" });
  await expect(dialog.getByRole("alert")).toContainText("Couldn't load where tests can go");
});

test("the plain text that can't be made says so, not 'Nothing yet'", async ({ page }) => {
  const owner = await seedPerson({ Acme: welcome });
  await signIn(page, owner);
  await openTemplateNamed(page, "welcome");
  await page.waitForLoadState("networkidle");
  await page.route("**/v1/preview", (route) =>
    route.request().method() === "POST" ? broken(route) : route.fallback(),
  );
  await page.reload();
  await showDeveloperDetails(page);
  const plain = page.locator("details", { has: page.getByRole("heading", { name: "Plain text" }) });
  await plain.locator("summary").click();
  await expect(plain.getByRole("alert")).toContainText("Couldn't load the plain text");
  await expect(plain).not.toContainText("Nothing yet");
});

test("Getting started that can't be read says so, and comes back with Try again", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  await signIn(page, owner);
  const fixed = await failReads(page, "/v1/sent");
  await page.reload();
  const main = page.getByRole("main");
  await expect(main.getByRole("alert")).toContainText("Couldn't load your getting-started steps");
  await fixed();
  await main.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("region", { name: "Getting started" })).toBeVisible();
});

test("common emails say when the workspaces can't be read, never 'Loading templates…' for good", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  const listed = await asPerson(owner, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  const accountId = accounts[0]!.accountId;
  const made = await asPerson(owner, "", "POST", `/v1/accounts/${accountId}/common-templates`, {
    name: "Booking",
    starter: "welcome",
  });
  const { id } = (await made.json()) as { id: string };
  await signIn(page, owner);
  await failReads(page, `/v1/accounts/${accountId}/workspaces`);

  await page.goto(`/a/${accountId}/emails/${id}`);
  await expect(page.getByRole("alert")).toContainText("Couldn't load your workspaces");

  await page.goto(`/a/${accountId}/emails`);
  await page.getByRole("button", { name: "New common email" }).click();
  const gallery = page.getByRole("dialog", { name: "New common email" });
  await expect(gallery.getByRole("alert")).toContainText("Couldn't load the templates");
  await expect(gallery).not.toContainText("Loading templates…");
});

test("the Account area and the start page say when the account can't be read", async ({ page }) => {
  const owner = await seedPerson({ Acme: welcome });
  const listed = await asPerson(owner, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  await signIn(page, owner);
  await failReads(page, "/v1/accounts");

  await page.goto(`/a/${accounts[0]!.accountId}`);
  await expect(page.getByRole("alert")).toContainText("Couldn't load your account");

  // Someone in no workspace: "ask for an invitation" would be a guess.
  await page.route(
    (url) => url.pathname === "/v1/workspaces",
    (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ status: 200, contentType: "application/json", body: '{"workspaces":[]}' })
        : route.fallback(),
  );
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Couldn't load your account");
  await expect(page.getByText("You're not in a workspace yet")).toHaveCount(0);
});

test("a sign-out the API refuses in the Account area says so", async ({ page }) => {
  const owner = await seedPerson({ Acme: welcome });
  const listed = await asPerson(owner, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  await signIn(page, owner);
  await page.goto(`/a/${accounts[0]!.accountId}`);
  await page.route("**/v1/auth/sign-out", broken);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("alert")).toContainText("Couldn't sign out");
  await expect(page.getByRole("navigation", { name: "Account" })).toBeVisible();
});

test("a copy the browser refuses says so: select it and copy it yourself", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new DOMException("Denied", "NotAllowedError")) },
    });
  });
  const owner = await seedPerson({ Acme: welcome });
  await signIn(page, owner);
  await goTo(page, "Keys");
  await page
    .getByRole("form", { name: "For developer tools" })
    .getByRole("button", { name: /^Make a test key/ })
    .click();
  await page.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(page.getByRole("button", { name: "Couldn't copy" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Select it and copy it yourself");
});

test("HTML that only reads like code saves; a real javascript: link is still held back", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  const workspaceId = owner.workspaces.Acme!;
  await asPerson(owner, workspaceId, "PUT", "/v1/templates/welcome/body-design", {
    design: { version: 1, elements: [{ id: "el_box", type: "html" }] },
  });
  await asPerson(owner, workspaceId, "PUT", "/v1/templates/welcome/slots/el_box.html/en-US", {
    value: "<p>Hello</p>",
  });
  await signIn(page, owner);
  await openTemplateNamed(page, "welcome");
  const designer = page.getByRole("region", { name: "Email designer" });
  await designer.getByRole("button", { name: /^HTML "Hello"/ }).click();
  const html = designer
    .getByRole("region", { name: "Properties" })
    .getByRole("textbox", { name: "HTML" });
  await html.fill("<p>Pick one = the best. Some links start javascript: we never use them.</p>");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: /Not saved|Couldn't save/ })).toHaveCount(
    0,
  );

  await html.fill('<a href="java\tscript:alert(1)">Click</a>');
  await expect(
    page.getByRole("alert").filter({ hasText: /Not saved|Couldn't save/ }),
  ).toBeVisible();
});

test("on a phone, the sent email in the Inbox view scrolls sideways inside the phone", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  await signIn(page, owner);
  await openTemplateNamed(page, "welcome");
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("group", { name: "Preview width" })
    .getByRole("button", { name: "Inbox", exact: true })
    .click();
  // The second phone: the email opened, at a phone's full width.
  const screen = page
    .getByRole("figure")
    .filter({ hasText: "Opened, in dark mode" })
    .getByTestId("phone-screen");
  await expect(screen).toBeVisible();
  // Its top in view, under the page's sticky header: the phone is taller than this window.
  await screen.evaluate((element) => {
    element.style.scrollMarginTop = "160px";
    element.scrollIntoView({ block: "start" });
  });
  const box = (await screen.boundingBox())!;
  // Wider than the phone's screen here, so it scrolls rather than being cut off.
  expect(await screen.evaluate((element) => element.scrollWidth)).toBeGreaterThan(box.width);
  // Over the screen's top left, beside its notch and above the email (its frame takes the wheel).
  await page.mouse.move(box.x + 24, box.y + 18);
  await page.mouse.wheel(200, 0);
  await expect.poll(() => screen.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
});

test("while the role loads, a Viewer sees no key form and can't edit a section", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  const workspaceId = owner.workspaces.Acme!;
  const made = await asPerson(owner, workspaceId, "POST", "/v1/sections", {
    name: "Sign-off",
    content: {
      design: { version: 1, elements: [{ id: "el_sign", type: "text" }] },
      texts: { "el_sign.text": { "en-US": "<p>The team</p>" } },
    },
  });
  const { id } = (await made.json()) as { id: string };
  const viewer = await joinAs(owner, "Acme", "viewer");
  await signInWithLink(page, viewer.email);

  // Who they are comes late.
  await page.route(
    (url) => url.pathname === "/v1/workspaces",
    async (route) => {
      await new Promise((done) => setTimeout(done, 1500));
      return route.fallback();
    },
  );
  await page.goto(`/w/${workspaceId}/keys`);
  await page.waitForTimeout(700);
  expect(await page.getByRole("button", { name: /^Make a test key/ }).count()).toBe(0);

  await page.goto(`/w/${workspaceId}/sections/${id}`);
  await page.waitForTimeout(700);
  expect(await page.getByRole("region", { name: "Blocks" }).count()).toBe(0);
});

test("Insert a field offers nothing of the Brand's look, so its logo is never loaded from its site there", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  const workspaceId = owner.workspaces.Acme!;
  await asPerson(owner, workspaceId, "PUT", "/v1/theme/logoUrl", {
    value: "https://cdn.example.com/logo.png",
  });
  await signIn(page, owner);
  await openTemplateNamed(page, "welcome");
  const subject = page.getByRole("textbox", { name: "Subject", exact: true });
  await mouseClick(page, subject);
  await page.getByRole("button", { name: "Insert a field" }).first().click();
  const menu = page.getByRole("menu", { name: "Fields" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Insert Logo" })).toHaveCount(0);
  await expect(menu.locator("img")).toHaveCount(0);
});
