import { expect, test, type Locator, type Page } from "@playwright/test";
import { apiUrl, asPerson, joinAs, seedPerson, signIn, signInWithLink } from "./seed.ts";
import { goTo, mouseClick, showDeveloperDetails, switcher } from "./ui.ts";

/**
 * Keys (docs/adr/0055): Settings → Keys in a workspace and Keys in the Account area, each with two
 * plain choices and a Test/Live toggle. Driven with the mouse, as a person would.
 */

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

/** Where the screens go, for a person to look at (set LIVERY_E2E_SHOTS to keep them). */
const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test.use({ viewport: { width: 1280, height: 800 } });

/** Whether Livery still accepts `key` (nothing is published, so a good key gets 404). */
async function works(key: string, workspace?: string): Promise<boolean> {
  const url = new URL("/v1/bundle", apiUrl);
  if (workspace) url.searchParams.set("workspace", workspace);
  const response = await fetch(url, { headers: { authorization: `Bearer ${key}` } });
  return response.status === 404;
}

/** The key the page shows once, after making or replacing one. */
async function shownKey(page: Page): Promise<string> {
  const field = page.getByRole("textbox", { name: "Your new key" });
  await expect(field).toHaveValue(/^lv_/);
  return field.inputValue();
}

function choice(page: Page, title: string): Locator {
  return page.getByRole("form", { name: title });
}

function row(page: Page, name: string): Locator {
  return page.getByRole("list", { name: "Keys" }).getByRole("listitem").filter({ hasText: name });
}

test("a Manager makes a live key for sending from their app, sees it once, then replaces and revokes it", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const workspaceId = owner.workspaces.Acme!;
  await signIn(page, owner);
  // Settings lists Keys for developers (or an app that sends); the page works by its address.
  await page.goto(`/w/${workspaceId}/keys`);
  await expect(page.getByRole("heading", { name: "Keys", level: 1 })).toBeVisible();
  await shot(page, "workspace-keys");

  const sending = choice(page, "For sending from your app");
  await expect(sending.getByRole("radio", { name: "Test" })).toBeChecked();
  await expect(sending).toContainText("Never reaches a real inbox");
  await mouseClick(page, sending.getByText("Live", { exact: true }));
  await expect(sending.getByRole("radio", { name: "Live" })).toBeChecked();
  await expect(sending).toContainText("Sends to real people");
  await mouseClick(page, sending.getByRole("button", { name: "Give it a name" }));
  await sending.getByLabel("Name", { exact: true }).fill("Booking app");
  await mouseClick(page, sending.getByRole("button", { name: /^Make a live key/ }));

  const first = await shownKey(page);
  expect(first).toMatch(new RegExp(`^lv_live_send_${workspaceId}_`));
  await shot(page, "workspace-key-shown");
  await mouseClick(page, page.getByRole("button", { name: "Done" }));
  await expect(page.getByText(first)).toBeHidden();

  const booked = row(page, "Booking app");
  await expect(booked).toContainText("Live");
  await expect(booked).toContainText("Sending from your app");
  // Read before anything uses the key: the list may load after the key is made.
  await expect(booked).toContainText("Never used");
  // Its text shows only with developer details on.
  await expect(booked).not.toContainText(first.slice(0, 6));
  expect(await works(first)).toBe(true);
  // works() above used it.
  await page.reload();
  await expect(booked).toContainText("Last used just now");
  await shot(page, "workspace-keys-list");

  await mouseClick(page, booked.getByRole("button", { name: "More for Booking app" }));
  await mouseClick(page, page.getByRole("menuitem", { name: /Replace with a new key/ }));
  await mouseClick(page, page.getByRole("alertdialog").getByRole("button", { name: "Replace" }));
  const second = await shownKey(page);
  expect(second).not.toBe(first);
  expect(await works(first)).toBe(false);
  expect(await works(second)).toBe(true);
  await mouseClick(page, page.getByRole("button", { name: "Done" }));

  await mouseClick(page, booked.getByRole("button", { name: "More for Booking app" }));
  await mouseClick(page, page.getByRole("menuitem", { name: "Revoke" }));
  await mouseClick(page, page.getByRole("alertdialog").getByRole("button", { name: "Revoke" }));
  await expect(booked).toBeHidden();
  expect(await works(second)).toBe(false);
});

test("a Manager makes their own test key for developer tools; as an Editor later they see only their own keys", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const workspaceId = owner.workspaces.Acme!;
  await asPerson(owner, workspaceId, "POST", "/v1/keys", { kind: "send", name: "production" });
  // Only Managers make keys (#77).
  const manager = await joinAs(owner, "Acme", "manager");
  await signInWithLink(page, manager.email);
  await goTo(page, "Keys");

  const tools = choice(page, "For developer tools");
  await mouseClick(page, tools.getByRole("button", { name: /^Make a test key/ }));
  expect(await shownKey(page)).toMatch(new RegExp(`^lv_test_developer_${workspaceId}_`));
  await expect(page.getByRole("region", { name: /is ready/ })).toContainText("livery login");
  await expect(page.getByRole("region", { name: /is ready/ })).toContainText("test key");
  await mouseClick(page, page.getByRole("button", { name: "Done" }));

  // Made an Editor, they keep the key, which now carries their Editor role.
  const { members } = (await (await asPerson(owner, workspaceId, "GET", "/v1/members")).json()) as {
    members: { memberId: string; email: string }[];
  };
  const { memberId } = members.find((member) => member.email === manager.email)!;
  await asPerson(owner, workspaceId, "PATCH", `/v1/members/${memberId}`, { role: "editor" });
  await page.reload();
  // An Editor makes no keys (#77): only their own are listed, to revoke.
  await expect(page.getByRole("heading", { name: "Your keys" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Make a key" })).toHaveCount(0);
  await expect(choice(page, "For sending from your app")).toHaveCount(0);
  await expect(choice(page, "For developer tools")).toHaveCount(0);

  const mine = row(page, "Developer key (test)");
  await expect(mine).toContainText("Test");
  await expect(mine).toContainText("Yours");
  await expect(mine).toContainText("Never used");
  await expect(page.getByRole("list", { name: "Keys" })).not.toContainText("production");
});

test("an Owner makes an Account key that works in every workspace, and revokes a workspace's key from the Account", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking, Globex: booking });
  const acme = owner.workspaces.Acme!;
  const globex = owner.workspaces.Globex!;
  const made = await asPerson(owner, globex, "POST", "/v1/keys", {
    kind: "send",
    mode: "live",
    name: "Globex app",
  });
  const globexKey = ((await made.json()) as { key: string }).key;
  const { accounts } = (await (await asPerson(owner, acme, "GET", "/v1/accounts")).json()) as {
    accounts: { accountId: string }[];
  };
  const accountId = accounts[0]!.accountId;
  // Someone else's developer key, which acts as them.
  const manager = await joinAs(owner, "Acme", "manager");
  await asPerson({ ...owner, cookie: manager.cookie }, acme, "POST", "/v1/keys", {
    kind: "developer",
    name: "Their laptop",
  });
  await signIn(page, owner);
  // Keys for every workspace are developers' business.
  await showDeveloperDetails(page);

  await mouseClick(page, switcher(page));
  const menu = page.getByRole("menu", { name: "Switch" });
  await mouseClick(page, menu.getByRole("menuitemradio", { name: /Every workspace and person/ }));
  await mouseClick(
    page,
    page.getByRole("navigation", { name: "Account" }).getByRole("link", { name: "Keys" }),
  );
  await expect(page.getByRole("heading", { name: "Keys", level: 1 })).toBeVisible();
  await expect(page.getByRole("main")).toContainText("work in every workspace");

  const sending = choice(page, "For sending from your app");
  await expect(
    sending.getByRole("button", { name: "About For sending from your app" }),
  ).toHaveAccessibleDescription(/naming the workspace each time/);
  await mouseClick(page, sending.getByRole("button", { name: /^Make a test key/ }));
  const accountKey = await shownKey(page);
  expect(accountKey).toMatch(new RegExp(`^lv_test_send_${accountId}_`));
  expect(await works(accountKey, acme)).toBe(true);
  expect(await works(accountKey, globex)).toBe(true);
  await expect(page.getByRole("region", { name: /is ready/ })).toContainText(
    "names the workspace each time it sends",
  );
  await mouseClick(page, page.getByRole("button", { name: "Done" }));

  await expect(row(page, "Send key (test)")).toContainText("Every workspace");
  const globexRow = row(page, "Globex app");
  await expect(globexRow).toContainText("Globex");
  await shot(page, "account-keys");

  // Only its own person replaces a developer key; anyone here can revoke it.
  const theirs = row(page, "Their laptop");
  await expect(theirs).toContainText(manager.email);
  await mouseClick(page, theirs.getByRole("button", { name: "More for Their laptop" }));
  await expect(page.getByRole("menuitem", { name: /Replace with a new key/ })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Revoke" })).toBeVisible();
  await page.keyboard.press("Escape");

  await mouseClick(page, globexRow.getByRole("button", { name: "More for Globex app" }));
  await mouseClick(page, page.getByRole("menuitem", { name: "Revoke" }));
  await mouseClick(page, page.getByRole("alertdialog").getByRole("button", { name: "Revoke" }));
  await expect(globexRow).toBeHidden();
  expect(await works(globexKey)).toBe(false);
  expect(await works(accountKey, globex)).toBe(true);
});

test("on a phone the Keys page fits, its choices stacked", async ({ page }) => {
  const owner = await seedPerson({ Acme: booking });
  await asPerson(owner, owner.workspaces.Acme!, "POST", "/v1/keys", {
    kind: "send",
    name: "A rather long key name here",
  });
  await signIn(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/w/${owner.workspaces.Acme!}/keys`);
  await expect(page.getByRole("heading", { name: "Keys", level: 1 })).toBeVisible();
  await expect(row(page, "A rather long key name here")).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const [sending, tools] = await Promise.all([
    choice(page, "For sending from your app").boundingBox(),
    choice(page, "For developer tools").boundingBox(),
  ]);
  expect(tools!.y).toBeGreaterThan(sending!.y + sending!.height - 1);
  await shot(page, "workspace-keys-phone");
});
