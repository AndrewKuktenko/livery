import { expect, test, type Page } from "@playwright/test";
import { seedStayline } from "../../reference-app/src/workspace.ts";
import { apiUrl, seedPerson, signIn } from "./seed.ts";
import { makeItOurs, mouseClick, SENT_EMAIL, steadyPoint } from "./ui.ts";

/**
 * Workspace fields (docs/adr/0056): filled in on Settings › Fields, inserted into an email from
 * "Insert a field" › Your workspace's fields, and shown in the preview. Driven with the mouse and
 * the keyboard, as a person would.
 */

/** Where the screens go, for a person to look at (set LIVERY_E2E_SHOTS to keep them). */
const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test.use({ viewport: { width: 1280, height: 860 } });

/** Stayline as the reference app seeds it, its Owner signed in. */
async function stayline(page: Page): Promise<string> {
  const person = await seedPerson({});
  const livery = { baseUrl: apiUrl, fetch: globalThis.fetch };
  const { workspaces } = await seedStayline({ ...livery, operator: person });
  const { workspaceId } = workspaces["metro-suites"];
  await signIn(page, person);
  await page.goto(`/w/${workspaceId}`);
  return workspaceId;
}

function nav(page: Page) {
  return page.getByRole("navigation", { name: "Main" });
}

function designer(page: Page) {
  return page.getByRole("region", { name: "Email designer" });
}

/** Opens Settings, which opens on Details. */
async function openDetails(page: Page): Promise<void> {
  await mouseClick(page, nav(page).getByRole("link", { name: /^Settings/ }));
  await expect(page.getByRole("heading", { level: 1, name: "Fields" })).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Metro Suites");
}

/** Clicks into a field and types, as a person does. */
async function typeInto(page: Page, label: string, text: string): Promise<void> {
  const field = page.getByLabel(label, { exact: true });
  await mouseClick(page, field);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text);
  await expect(field).toHaveValue(text);
}

/** The middle of `word` on the designer's canvas, where a person would click it. */
async function clickWord(page: Page, word: string): Promise<void> {
  const canvas = designer(page).getByRole("list", { name: "Email", exact: true });
  await expect(canvas.getByText(word, { exact: false }).first()).toBeVisible();
  const point = await steadyPoint(page, () => wordPoint(page, word));
  await page.mouse.click(point.x, point.y);
}

/** Where `word` is on the canvas now. */
async function wordPoint(page: Page, word: string): Promise<{ x: number; y: number }> {
  const point = await page.evaluate((wanted) => {
    const root = document.querySelector('[aria-label="Email"]');
    if (!root) return undefined;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text;
      const at = text.data.indexOf(wanted);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + wanted.length);
      const box = range.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }
    return undefined;
  }, word);
  if (!point) throw new Error(`"${word}" isn't on the canvas`);
  return point;
}

test("a Manager fills in the phone number, inserts it into an email from Your workspace, and the preview shows it", async ({
  page,
}) => {
  const workspaceId = await stayline(page);
  await openDetails(page);
  await shot(page, "details-empty");
  await typeInto(page, "Phone", "+1 555 0100");
  await typeInto(page, "Website", "stayline.example");
  // Saved as typed, like every field: no Save button, and not live until published.
  await expect(page.getByRole("button", { name: "Save fields" })).toHaveCount(0);
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByRole("main")).toContainText("Not live yet ·");
  await page.keyboard.press("Tab");
  // The web address is stored as a link.
  await expect(page.getByLabel("Website", { exact: true })).toHaveValue("https://stayline.example");
  await shot(page, "details-filled");

  await page.goto(`/w/${workspaceId}/templates/booking_confirmed`);
  await expect(designer(page).getByRole("list", { name: "Email", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Subject" })).toHaveText(/Booking/);
  await page.waitForLoadState("networkidle");
  await clickWord(page, "forward");
  const editing = designer(page).locator('[role="textbox"][contenteditable="true"]');
  await expect(editing).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type(" Questions? Call us at ");
  // Booking confirmed is the Account's email: once the first edit's save is due, a dialog asks
  // whether to make it this workspace's own, and takes the focus. Answered here, before the
  // details menu: on CI's slower runner it opened over the menu, which closed.
  await makeItOurs(page);
  await expect(editing).toBeFocused();

  await mouseClick(
    page,
    designer(page).getByTestId("format-bar").getByRole("button", { name: "Insert a field" }),
  );
  const picker = page.getByRole("menu", { name: "Fields" });
  const yours = picker.getByRole("group", { name: "Your workspace's fields" });
  await expect(yours).toBeVisible();
  const phone = yours.getByRole("menuitem", { name: "Insert Phone" });
  // Each detail by its name.
  await expect(phone).toContainText("Phone");
  // The list scrolls: "Your workspace" is below this email's own details.
  await phone.scrollIntoViewIfNeeded();
  await shot(page, "picker-your-workspace");
  await mouseClick(page, phone);

  const chip = editing.locator(`.liquid-chip[data-liquid="{{ workspace.phone }}"]`);
  await expect(chip).toHaveText("+1 555 0100");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  // The "Your version" banner grows a row once the save lands, moving the designer down; aim after.
  await expect(page.getByRole("button", { name: /^Go back to .+'s email$/ })).toBeVisible();
  await page.waitForLoadState("networkidle");

  await mouseClick(
    page,
    designer(page)
      .getByRole("group", { name: "Preview width" })
      .getByRole("button", { name: "Inbox", exact: true }),
  );
  await expect(page.frameLocator(SENT_EMAIL).locator("body")).toContainText(
    "Questions? Call us at +1 555 0100",
  );
  await shot(page, "preview-with-phone");
});

test("the Account's Owner adds a field every workspace gets; it's filled in, offered under Your workspace, and removed again", async ({
  page,
}) => {
  const workspaceId = await stayline(page);
  await openDetails(page);
  // Fields are added on Account › Fields, where Settings links.
  await mouseClick(page, page.getByRole("link", { name: /^Add fields every workspace fills in/ }));
  const filled = page.getByRole("region", { name: "Filled in by each workspace" });
  await mouseClick(page, filled.getByRole("button", { name: "Add a field", exact: true }));
  const form = page.getByRole("form", { name: "Add a field" });
  await expect(form.getByLabel("Field name")).toBeFocused();
  await page.keyboard.type("Office hours");
  await shot(page, "details-add-field");
  await mouseClick(page, form.getByRole("button", { name: "Add field" }));
  await expect(form).toHaveCount(0);
  await expect(filled.getByRole("listitem").filter({ hasText: "Office hours" })).toBeVisible();
  await page.goto(`/w/${workspaceId}/details`);

  await typeInto(page, "Office hours", "9 to 5, Monday to Friday");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await shot(page, "details-custom-field");

  await page.goto(`/w/${workspaceId}/templates/booking_confirmed`);
  await expect(designer(page).getByRole("list", { name: "Email", exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await clickWord(page, "forward");
  await mouseClick(
    page,
    designer(page).getByTestId("format-bar").getByRole("button", { name: "Insert a field" }),
  );
  const hours = page
    .getByRole("menu", { name: "Fields" })
    .getByRole("group", { name: "Your workspace's fields" })
    .getByRole("menuitem", { name: "Insert Office hours" });
  await expect(hours).toContainText("Office hours");
  await hours.scrollIntoViewIfNeeded();
  // Inserted, its chip shows this Workspace's value.
  await mouseClick(page, hours);
  const editing = designer(page).locator('[role="textbox"][contenteditable="true"]');
  await expect(
    editing.locator(`.liquid-chip[data-liquid="{{ workspace.officeHours }}"]`),
  ).toHaveText("9 to 5, Monday to Friday");
  await makeItOurs(page);
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  // The "Your version" banner grows a row once the save lands, moving the designer down; aim after.
  await expect(page.getByRole("button", { name: /^Go back to .+'s email$/ })).toBeVisible();
  await page.waitForLoadState("networkidle");

  await openDetails(page);
  await mouseClick(page, page.getByRole("link", { name: /^Add fields every workspace fills in/ }));
  await mouseClick(page, page.getByRole("button", { name: "More for Office hours" }));
  await mouseClick(page, page.getByRole("menuitem", { name: /^Remove this field/ }));
  const confirm = page.getByRole("dialog", { name: "Remove “Office hours”?" });
  await expect(confirm).toContainText("show nothing in its place");
  await mouseClick(page, confirm.getByRole("button", { name: "Remove field" }));
  await expect(page.getByRole("button", { name: "More for Office hours" })).toHaveCount(0);
});

test("Details works on a phone-width window", async ({ page }) => {
  const person = await seedPerson({});
  const livery = { baseUrl: apiUrl, fetch: globalThis.fetch };
  const { workspaces } = await seedStayline({ ...livery, operator: person });
  const { workspaceId } = workspaces["harbor-lodge"];
  await signIn(page, person);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/w/${workspaceId}/details`);
  await expect(page.getByRole("heading", { level: 1, name: "Fields" })).toBeVisible();
  const phone = page.getByLabel("Phone", { exact: true });
  await mouseClick(page, phone);
  await page.keyboard.type("+1 555 0100");
  // Nothing sticks out sideways.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await shot(page, "details-phone-width");
});
