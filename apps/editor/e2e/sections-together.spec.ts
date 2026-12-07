import { WORKSPACE_HEADER } from "@livery/contract";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  apiUrl,
  asPerson,
  joinAs,
  openEmailPublish,
  seedPerson,
  signIn,
  type SeededPerson,
} from "./seed.ts";
import { goTo } from "./ui.ts";

/**
 * Saved sections across emails (docs/adr/0066; the final UX check's blocker and its section
 * bugs, and the review's D5 and F6): two emails from the same template share a synced footer and
 * both publish; a section added with nothing selected goes at the end, above the footer, in sync
 * as it was saved; "Ready to send?" says each problem in plain words and links only where it can
 * go; a request to publish a section is decided on its page. Driven with the real mouse.
 */

test.use({ viewport: { width: 1280, height: 900 } });

const notes = {
  template: "notes",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Notes" },
};

/** Acme, with two emails made from the Welcome template: First and Second. */
async function twoWelcomes(): Promise<SeededPerson> {
  const owner = await seedPerson({ Acme: notes });
  for (const [key, name] of [
    ["first", "First"],
    ["second", "Second"],
  ] as const) {
    await asPerson(owner, owner.workspaces.Acme!, "PUT", `/v1/templates/${key}`, {
      schema: { type: "object", properties: {} },
      sample: {},
      source: "editor",
      name,
      starter: "welcome",
    });
  }
  return owner;
}

function designer(page: Page): Locator {
  return page.getByRole("region", { name: "Email designer" });
}

function body(page: Page): Locator {
  return designer(page).getByRole("list", { name: "Email", exact: true });
}

const FOOTER = /^Text "You're getting this email/;

async function openEmail(page: Page, name: string): Promise<void> {
  await goTo(page, "Emails");
  await page
    .getByRole("main")
    .getByRole("link", { name: new RegExp(`^${name}`) })
    .click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  await expect(body(page).getByRole("button", { name: FOOTER })).toBeVisible();
  await page.waitForLoadState("networkidle");
}

/** The email's blocks at the top level, by name, in order. */
async function topLevel(page: Page): Promise<string[]> {
  return body(page)
    .locator(":scope > li")
    .evaluateAll((items) => items.flatMap((item) => item.getAttribute("aria-label") ?? []));
}

async function saved(page: Page): Promise<void> {
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
}

async function addSection(page: Page, name: string): Promise<Locator> {
  await designer(page)
    .getByRole("region", { name: "Sections" })
    .getByRole("button", { name })
    .click();
  const add = page.getByRole("dialog", { name: `Add "${name}"` });
  await expect(add).toBeVisible();
  return add;
}

async function publishes(page: Page, name: string): Promise<void> {
  const review = await openEmailPublish(page, name);
  const ready = review.getByRole("region", { name: "Ready to send?" });
  await expect(ready).not.toContainText("Checking");
  await expect(ready).not.toContainText("Fix before publishing");
  await review.getByRole("button", { name: `Publish ${name}` }).click();
  await expect(page.getByRole("status").filter({ hasText: `${name} is live` })).toBeVisible();
}

test("a footer saved in sync from one email goes into another from the same template, at the end, and both publish", async ({
  page,
}) => {
  const owner = await twoWelcomes();
  await signIn(page, owner);

  await openEmail(page, "First");
  await body(page).getByRole("button", { name: FOOTER }).click();
  await designer(page)
    .getByRole("region", { name: "Properties" })
    .getByRole("button", { name: /^Save .* as a section$/ })
    .click();
  const save = page.getByRole("dialog", { name: "Save as section" });
  await save.getByRole("textbox", { name: "Name" }).fill("My footer");
  await save.getByRole("switch", { name: "Keep in sync" }).click();
  await save.getByRole("button", { name: "Save section" }).click();
  await expect(
    body(page).getByRole("button", { name: 'Section "My footer"', exact: true }),
  ).toBeVisible();
  await saved(page);
  await publishes(page, "First");

  // Second: nothing selected. It goes at the end of the email, after Second's own footer, in sync.
  await openEmail(page, "Second");
  const add = await addSection(page, "My footer");
  await expect(add.getByRole("switch", { name: "Keep in sync" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await add.getByRole("button", { name: "Add section" }).click();
  await saved(page);
  const order = await topLevel(page);
  expect(order.at(-1)).toBe('Section "My footer"');
  expect(order.at(-2)).toMatch(FOOTER);
  await publishes(page, "Second");
});

test("a section saved before, whose blocks have the same IDs as the email's own, still publishes in sync", async ({
  page,
}) => {
  const owner = await twoWelcomes();
  // As sections were saved before: with the template's own IDs (el_footer).
  await asPerson(owner, owner.workspaces.Acme!, "POST", "/v1/sections", {
    name: "Old footer",
    content: {
      design: { version: 1, elements: [{ id: "el_footer", type: "text" }] },
      texts: { "el_footer.text": { "en-US": "<p>Our old footer</p>" } },
    },
  });
  await signIn(page, owner);
  await openEmail(page, "Second");
  const add = await addSection(page, "Old footer");
  await add.getByRole("switch", { name: "Keep in sync" }).click();
  await expect(add.getByRole("switch", { name: "Keep in sync" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await add.getByRole("button", { name: "Add section" }).click();
  await saved(page);
  await expect(body(page).getByRole("button", { name: FOOTER })).toBeVisible();
  await publishes(page, "Second");
});

test("Ready to send? says each problem in plain words, and links only where it can go", async ({
  page,
}) => {
  const owner = await twoWelcomes();
  await signIn(page, owner);
  await openEmail(page, "Second");
  await page.route("**/v1/checks", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        checks: [
          {
            check: "design",
            level: "error",
            template: "second",
            message: `second's Body design: Element ID "el_footer" is used twice; each Element needs its own`,
          },
          {
            check: "slots",
            level: "error",
            template: "second",
            message: "second has no en-US body: its Body design has no Elements",
          },
          {
            check: "html_support",
            level: "warning",
            template: "second",
            element: "el_HtmlBox",
            message: `second: Element "el_HtmlBox"'s HTML (en-US): some inboxes drop a <style>`,
          },
        ],
      }),
    }),
  );
  const review = await openEmailPublish(page, "Second");
  const ready = review.getByRole("region", { name: "Ready to send?" });
  await expect(ready).toContainText(
    "Two of its blocks are the same block. Remove the synced section and add it again.",
  );
  await expect(ready).toContainText("An HTML block: some inboxes drop");
  await expect(ready).not.toContainText("el_HtmlBox");
  await expect(ready).not.toContainText("Element ID");
  // The empty-body line is about this email, nowhere in particular: no link that does nothing.
  await expect(ready).toContainText("It has nothing in it yet. Add a block.");
  await expect(ready.getByRole("link", { name: /nothing in it yet/ })).toHaveCount(0);
  // The twice-used block opens where it is.
  await expect(ready.getByRole("link", { name: /same block/ })).toHaveAttribute(
    "href",
    /block=el_footer/,
  );
});

test("a request to publish a synced section names it, and is decided on the section's page", async ({
  page,
}) => {
  const owner = await twoWelcomes();
  const workspaceId = owner.workspaces.Acme!;
  const made = await asPerson(owner, workspaceId, "POST", "/v1/sections", {
    name: "Sign-off",
    content: {
      design: { version: 1, elements: [{ id: "el_sign", type: "text" }] },
      texts: { "el_sign.text": { "en-US": "<p>The team</p>" } },
    },
  });
  const { id } = (await made.json()) as { id: string };
  const editor = await joinAs(owner, "Acme", "editor");
  const asked = await fetch(new URL("/v1/publish-requests", apiUrl), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: apiUrl,
      cookie: editor.cookie,
      [WORKSPACE_HEADER]: workspaceId,
    },
    body: JSON.stringify({
      only: { templates: [], theme: false, layout: false, details: false, sections: [id] },
    }),
  });
  expect(asked.status, await asked.clone().text()).toBe(201);

  await signIn(page, owner);
  const waiting = page.getByRole("region", { name: /Waiting for you/ });
  await expect(waiting).toContainText("Sign-off");
  await expect(waiting).not.toContainText("Workspace fields");
  await waiting.getByRole("link", { name: "Review" }).click();
  await expect(page).toHaveURL(new RegExp(`/sections/${id}`));
  const request = page.getByRole("region", { name: "Request to publish Sign-off" });
  await expect(request).toBeVisible();
  await expect(request.getByRole("button", { name: "Review and publish" })).toBeVisible();
});

test("sections that can't be loaded say so, never 'Loading…' for good", async ({ page }) => {
  const owner = await twoWelcomes();
  await page.route("**/v1/sections", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "internal", message: "Internal error" } }),
        })
      : route.fallback(),
  );
  await signIn(page, owner);
  await openEmail(page, "First");
  const sections = designer(page).getByRole("region", { name: "Sections" });
  await expect(sections.getByRole("alert")).toContainText("Couldn't load your sections");
  await expect(sections).not.toContainText("Loading…");
});
