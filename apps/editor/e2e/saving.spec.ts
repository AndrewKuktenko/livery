import { expect, test, type Page, type Route } from "@playwright/test";
import { asPerson, seedPerson, type SeededPerson } from "./seed.ts";
import { goTo } from "./ui.ts";

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

async function openTheme(page: Page, person: SeededPerson): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password", { exact: true }).fill(person.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await goTo(page, "Theme");
  await expect(page.getByLabel("Sender name", { exact: true })).toBeVisible();
}

/** The Workspace's stored sender name, read through the API. */
async function storedFooter(person: SeededPerson): Promise<string> {
  const response = await asPerson(person, person.workspaces.Acme!, "GET", "/v1/theme");
  const theme = (await response.json()) as { fields: { senderName: { value: string } } };
  return theme.fields.senderName.value;
}

const isFooterSave = (url: URL) => url.pathname === "/v1/theme/senderName";

test("two saves of the same field land in order, so the last edit is the one stored", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await openTheme(page, person);

  // Hold the first save on the way to the API until the second edit has had its chance to save.
  let releaseFirst!: () => void;
  const firstHeld = new Promise<void>((resolve) => (releaseFirst = resolve));
  let firstSeen!: () => void;
  const firstArrived = new Promise<void>((resolve) => (firstSeen = resolve));
  let saves = 0;
  await page.route(isFooterSave, async (route: Route) => {
    saves += 1;
    if (saves === 1) {
      firstSeen();
      await firstHeld;
    }
    await route.continue();
  });

  const footer = page.getByLabel("Sender name", { exact: true });
  await footer.fill("First");
  await firstArrived;
  await footer.fill("Second");
  // Past the autosave delay: an unserialised second save would be sent and stored by now.
  await page.waitForTimeout(800);
  releaseFirst();

  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await expect.poll(() => storedFooter(person)).toBe("Second");
});

test("a failed save keeps Publish disabled until the edit is stored", async ({ page }) => {
  const person = await seedPerson({ Acme: booking });
  await openTheme(page, person);

  await page.route(isFooterSave, (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "internal", message: "Internal error" } }),
    }),
  );
  const footer = page.getByLabel("Sender name", { exact: true });
  await footer.fill("Lost?");
  // In a manager's words: never the server's own "Internal error".
  await expect(page.getByRole("alert")).toContainText(
    "Couldn't save. Check your connection. Livery keeps trying",
  );
  await expect(page.getByText("Internal error")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Publish" })).toBeDisabled();

  await page.unroute(isFooterSave);
  await footer.fill("Kept");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish" })).toBeEnabled();
  expect(await storedFooter(person)).toBe("Kept");
});

test("signing out right after an edit saves it first, and forgets the last Workspace", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await openTheme(page, person);

  await page.getByLabel("Sender name", { exact: true }).fill("Typed just before signing out");
  await page.getByRole("button", { name: "Sign out" }).click();

  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  expect(await storedFooter(person)).toBe("Typed just before signing out");
  expect(await page.evaluate(() => localStorage.getItem("livery.lastWorkspace"))).toBeNull();
});

test("a sign-out the API refuses says so and stays signed in", async ({ page }) => {
  const person = await seedPerson({ Acme: booking });
  await openTheme(page, person);

  await page.route("**/v1/auth/sign-out", (route) =>
    route.fulfill({ status: 500, contentType: "application/json", body: "{}" }),
  );
  await page.getByRole("button", { name: "Sign out" }).click();

  await expect(page.getByRole("alert")).toContainText("Couldn't sign out");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("a save that fails while the API is down is kept and retried, even after leaving the page", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await openTheme(page, person);

  await page.route("**/v1/**", (route) => route.abort());
  await page.getByLabel("Sender name", { exact: true }).fill("Typed while offline");
  await expect(page.getByRole("alert")).toContainText(/Not saved|Couldn't save/);
  // Nothing stops the operator leaving; the edit isn't dropped, and the header still says so.
  await goTo(page, "Sent");
  await expect(page.getByRole("alert")).toContainText(/Not saved|Couldn't save/);

  await page.unroute("**/v1/**");
  await expect.poll(() => storedFooter(person), { timeout: 20_000 }).toBe("Typed while offline");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await goTo(page, "Theme");
  await expect(page.getByLabel("Sender name", { exact: true })).toHaveValue("Typed while offline");
});

test("coming back to a field whose save failed shows the unsaved edit, and saves it", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await openTheme(page, person);

  await page.route(isFooterSave, (route) => route.abort());
  await page.getByLabel("Sender name", { exact: true }).fill("Not stored yet");
  await expect(page.getByRole("alert")).toContainText(/Not saved|Couldn't save/);
  await goTo(page, "Sent");
  await page.goBack();

  await expect(page.getByLabel("Sender name", { exact: true })).toHaveValue("Not stored yet");
  await page.unroute(isFooterSave);
  await expect.poll(() => storedFooter(person), { timeout: 20_000 }).toBe("Not stored yet");
});

test("closing the tab with an unsaved edit asks first", async ({ page }) => {
  const person = await seedPerson({ Acme: booking });
  await openTheme(page, person);

  await page.route(isFooterSave, (route) => route.abort());
  await page.getByLabel("Sender name", { exact: true }).fill("Unsaved");
  await expect(page.getByRole("alert")).toContainText(/Not saved|Couldn't save/);
  const asked = new Promise<string>((resolve) =>
    page.once("dialog", (dialog) => {
      resolve(dialog.type());
      void dialog.dismiss();
    }),
  );
  await page.close({ runBeforeUnload: true });
  expect(await asked).toBe("beforeunload");
});

test("on a phone the save status, and a failed save, show beside Publish", async ({ page }) => {
  const person = await seedPerson({ Acme: booking });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password", { exact: true }).fill(person.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  const banner = page.getByRole("banner");
  await expect(banner).toBeVisible();
  await page.goto(`/w/${person.workspaces.Acme!}/theme`);

  await page.getByLabel("Sender name", { exact: true }).fill("From my phone");
  await expect(banner.getByText("Saved", { exact: true })).toBeVisible();
  await page.route(isFooterSave, (route) => route.abort());
  await page.getByLabel("Sender name", { exact: true }).fill("From my phone, offline");
  await expect(banner.getByText("Not saved", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText(/Not saved|Couldn't save/);
});

test("a Brand field saved as you leave it says Saved beside it, for a moment", async ({ page }) => {
  const person = await seedPerson({ Acme: booking });
  await openTheme(page, person);
  const replyTo = page.getByLabel("Replies go to", { exact: true });
  await replyTo.fill("desk@acme.example");
  await replyTo.blur();
  const field = page.locator("#field-replyTo");
  await expect(field.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await expect(field.getByRole("status").filter({ hasText: "Saved" })).toHaveCount(0, {
    timeout: 5_000,
  });
});
