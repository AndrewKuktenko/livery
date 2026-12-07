/**
 * Plain words everywhere (#75, #80): with developer details off, no page of the editor, nor the
 * email page's menus and dialogs, says a developer's word (BANNED_WORDS) or an email's key. The
 * walk takes in an email's Send, a common email, a saved section, and the sign-up and invitation
 * pages. Pages for developers (the Layout code, Connected assistants) say what they
 * are instead, and aren't walked, nor is "Send from your app", which an email's ⋯ menu offers
 * only to developers. Driven with the mouse.
 */
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { bannedIn } from "./plain-words.ts";
import { apiUrl, asPerson, linkIn, seedPerson, signIn } from "./seed.ts";
import { mouseClick, openEmailMenu, openFromEmailMenu, openFromHeader } from "./ui.ts";

/** A developer's email, pushed with its personal details, and one made in the editor. */
const KEY = "booking.confirmed";
const MADE = "guest_welcome";

const booking = {
  template: KEY,
  schema: {
    type: "object",
    properties: {
      firstName: { type: "string" },
      booking: { type: "object", properties: { date: { type: "string" } } },
    },
  },
  sample: { firstName: "Ada", booking: { date: "12 May" } },
  slots: {
    subject: "Your booking",
    preheader: "See you soon",
    body: "<p>Hi {{ firstName }}, see you on {{ booking.date }}.</p>",
  },
};

test.use({ viewport: { width: 1280, height: 860 } });

/** Everything a person reads on the page: its text, and its tooltips, labels and placeholders. */
async function words(page: Page): Promise<string> {
  return page.evaluate(() => {
    const named = [
      ...document.querySelectorAll("[title], [aria-label], [placeholder], [aria-description]"),
    ].flatMap((element) =>
      ["title", "aria-label", "placeholder", "aria-description"].map(
        (attribute) => element.getAttribute(attribute) ?? "",
      ),
    );
    return [document.body.innerText, ...named].join("\n");
  });
}

/** Closes the open dialog, as its Escape or its own button does. */
async function closeDialog(page: Page): Promise<void> {
  const dialog = page.getByRole("dialog");
  await expect(async () => {
    if (await dialog.isVisible()) {
      await dialog.focus();
      await page.keyboard.press("Escape");
    }
    await expect(dialog).toHaveCount(0, { timeout: 1000 });
  }).toPass();
}

/** Calls the API with a developer key, as an AI assistant or script would. */
async function asAgent(key: string, method: string, path: string, body?: unknown) {
  const response = await fetch(new URL(path, apiUrl), {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  expect(response.ok, `${method} ${path}: ${await response.clone().text()}`).toBe(true);
}

test("with developer details off, no page names a developer's word or an email's key", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const person = await seedPerson({ Acme: booking });
  const workspaceId = person.workspaces.Acme!;
  // What fills the audit log, Versions and Publish requests: a publish, and an assistant's
  // change and its request to publish it.
  await asPerson(person, workspaceId, "POST", "/v1/publish");
  const created = await asPerson(person, workspaceId, "POST", "/v1/keys", {
    kind: "developer",
    name: "assistant",
  });
  const { key: developerKey } = (await created.json()) as { key: string };
  await asAgent(developerKey, "PUT", `/v1/templates/${KEY}/slots/subject/en-US`, {
    value: "Booked!",
  });
  await asAgent(developerKey, "POST", "/v1/publish-requests", { only: { templates: [KEY] } });
  // An email made in the editor from a design, with its logo, button and divider.
  await asPerson(person, workspaceId, "PUT", `/v1/templates/${MADE}`, {
    name: "Warm welcome",
    source: "editor",
    starter: "welcome",
    schema: { type: "object", properties: {} },
    sample: {},
  });
  // What your app reported while sending, on Alerts.
  const sending = await asPerson(person, workspaceId, "POST", "/v1/keys", {
    kind: "send",
    name: "app",
  });
  const { key: sendKey } = (await sending.json()) as { key: string };
  await asAgent(sendKey, "POST", "/v1/alerts", {
    events: [{ template: KEY, version: 1, count: 2, errorClass: "RenderLimitError" }],
  });
  const listed = await asPerson(person, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  const accountId = accounts[0]!.accountId;
  // A common email, made from a design, and a saved section.
  const common = await asPerson(person, "", "POST", `/v1/accounts/${accountId}/common-templates`, {
    name: "House rules",
    starter: "welcome",
  });
  const { id: commonId } = (await common.json()) as { id: string };
  const saved = await asPerson(person, workspaceId, "POST", "/v1/sections", {
    name: "Sign-off",
    content: {
      design: { version: 1, elements: [{ id: "el_sign", type: "text" }] },
      texts: { "el_sign.text": { "en-US": "<p>The team</p>" } },
    },
  });
  const { id: sectionId } = (await saved.json()) as { id: string };
  // An invitation waiting for someone new.
  const invitee = `new-${randomUUID().slice(0, 8)}@example.test`;
  await asPerson(person, workspaceId, "POST", "/v1/invitations", {
    email: invitee,
    role: "editor",
  });

  await signIn(page, person);
  const found: string[] = [];
  async function check(where: string): Promise<void> {
    // Whatever is loading has loaded.
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    const hits = bannedIn(await words(page), [KEY, MADE]);
    for (const hit of new Set(hits)) found.push(`${where}: ${hit}`);
  }

  const pages: [path: string, heading: string][] = [
    [`/w/${workspaceId}`, "Emails"],
    [`/w/${workspaceId}/templates/${KEY}`, "Booking confirmed"],
    [`/w/${workspaceId}/theme`, "Brand"],
    [`/w/${workspaceId}/sent`, "Sent"],
    [`/w/${workspaceId}/sent?view=test`, "Sent"],
    [`/w/${workspaceId}/details`, "Fields"],
    [`/w/${workspaceId}/members`, "People"],
    [`/w/${workspaceId}/sending`, "Sending"],
    [`/w/${workspaceId}/sending/domain`, "Send from your own domain"],
    [`/w/${workspaceId}/keys`, "Keys"],
    [`/w/${workspaceId}/versions`, "Versions"],
    [`/w/${workspaceId}/publish-requests`, "Publish requests"],
    [`/w/${workspaceId}/alerts`, "Alerts"],
    [`/w/${workspaceId}/audit`, "Audit log"],
    [`/w/${workspaceId}/settings`, "Advanced"],
    [`/w/${workspaceId}/notifications`, "Notifications"],
    [`/a/${accountId}`, "Workspaces"],
    [`/a/${accountId}/emails`, "Common emails"],
    [`/a/${accountId}/settings`, "Settings"],
    [`/a/${accountId}/brand`, "Brand"],
    [`/a/${accountId}/people`, "People"],
    [`/a/${accountId}/keys`, "Keys"],
    [`/a/${accountId}/sending`, "Sending"],
    [`/a/${accountId}/plan`, "Plan"],
    [`/a/${accountId}/activity`, "Activity"],
    [`/a/${accountId}/emails/${commonId}`, "House rules"],
    [`/w/${workspaceId}/sections/${sectionId}`, "Sign-off"],
  ];
  for (const [path, heading] of pages) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
    await check(path);
    // With the developer switch off, Sending (a workspace's and the account's) and Plan say
    // nothing of "your app" (#83, #82): sending from your app is for developers (#80).
    if (path.endsWith("/sending") || path.endsWith("/plan")) {
      for (const line of (await page.getByRole("main").innerText()).split("\n")) {
        if (/\byour app\b/i.test(line)) found.push(`${path}: "your app": ${line.trim()}`);
      }
    }
  }

  // Each email's page: what's folded away, its menu and dialogs, the personal info to insert
  // and each block's settings.
  for (const [key, name] of [
    [KEY, "Booking confirmed"],
    [MADE, "Warm welcome"],
  ] as const) {
    await page.goto(`/w/${workspaceId}/templates/${key}`);
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    // Who may publish it, its name in code and more text fields are for developers.
    await expect(page.getByText("Email settings")).toHaveCount(0);
    await mouseClick(page, page.getByRole("button", { name: "Insert a field" }).first());
    await expect(page.getByRole("menu", { name: "Fields" })).toBeVisible();
    await check(`${name}: Insert a field`);
    await page.keyboard.press("Escape");
    await openEmailMenu(page);
    await check(`${name}: ⋯`);
    await page.keyboard.press("Escape");
    for (const item of ["Fields", "History", "Save as template", "Download a copy"]) {
      await openFromEmailMenu(page, item);
      await check(`${name}: ${item}`);
      await closeDialog(page);
    }
    for (const [button, dialog] of [
      ["Send test", "Send a test"],
      ["Send", `Send “${name}”`],
      ["Publish", `Publish ${name}?`],
    ] as const) {
      await openFromHeader(
        page,
        page.getByRole("main").getByRole("button", { name: button, exact: true }).first(),
        page.getByRole("dialog", { name: dialog }),
      );
      await check(`${name}: ${dialog}`);
      await closeDialog(page);
    }
    const handles = page
      .getByRole("list", { name: "Email", exact: true })
      .getByRole("button", { name: /^Move / });
    await expect(handles.first()).toBeVisible();
    for (const handle of await handles.all()) {
      const block = ((await handle.getAttribute("aria-label")) ?? "").replace(/^Move /, "");
      const box = await handle.boundingBox();
      if (!box) continue;
      // The block itself, beside its handle.
      await page.mouse.click(box.x + box.width + 48, box.y + box.height / 2);
      await check(`${name}: ${block} selected`);
    }
  }
  await page.goto(`/w/${workspaceId}`);
  await mouseClick(page, page.getByRole("button", { name: "New email" }).first());
  await expect(page.getByRole("dialog", { name: "New email" })).toBeVisible();
  await check("New email");
  await page.keyboard.press("Escape");

  // Signed out: the sign-up page, and the invitation's.
  const signedOut = await page.context().browser()!.newContext();
  const stranger = await signedOut.newPage();
  const asStranger = async (where: string) => {
    await expect(stranger.locator('[aria-busy="true"]')).toHaveCount(0);
    const hits = bannedIn(await words(stranger), [KEY, MADE]);
    for (const hit of new Set(hits)) found.push(`${where}: ${hit}`);
  };
  await stranger.goto("/sign-up");
  await expect(stranger.getByRole("heading", { level: 1 })).toBeVisible();
  await asStranger("Sign up");
  await stranger.goto(await linkIn(invitee, "Join Acme"));
  await expect(stranger.getByRole("heading", { level: 1 })).toBeVisible();
  await asStranger("Invitation");
  await signedOut.close();

  expect(found, found.join("\n")).toEqual([]);
});
