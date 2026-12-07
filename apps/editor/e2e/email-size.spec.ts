import { expect, test, type Locator, type Page } from "@playwright/test";
import { asPerson, openEmailPublish, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { mouseClick } from "./ui.ts";

/**
 * An email Gmail would cut off publishes with a suggestion that says so (ADR 0094), at a
 * computer's and a phone's width; and a block's leftover text (an Element Slot no block uses) is
 * never listed to a manager.
 */

const template = "booking.confirmed";
const SHOTS = process.env.LIVERY_E2E_SHOTS;

/** A person whose email is `elements`, with these texts. */
async function seed(elements: unknown[], texts: Record<string, string>): Promise<SeededPerson> {
  const person = await seedPerson({
    Harbour: {
      template,
      schema: { type: "object", properties: {} },
      sample: {},
      slots: { subject: "Our summer catalogue", preheader: "Everything on sale this month" },
    },
  });
  const id = person.workspaces.Harbour!;
  await asPerson(person, id, "PUT", "/v1/theme/senderName", { value: "Harbour Hotel" });
  await asPerson(person, id, "PUT", `/v1/templates/${template}/body-design`, {
    design: { version: 1, elements },
  });
  for (const [slot, value] of Object.entries(texts)) {
    await asPerson(person, id, "PUT", `/v1/templates/${template}/slots/${slot}/en-US`, { value });
  }
  return person;
}

/** Eight long texts: about 120 KB of words, past what Gmail shows. */
function longEmail(): [unknown[], Record<string, string>] {
  const ids = Array.from({ length: 8 }, (_, index) => `el_t${String(index)}`);
  const paragraph = `<p>${"Rooms with a view of the harbour, breakfast on the terrace and late checkout. ".repeat(12)}</p>`;
  return [
    ids.map((id) => ({ id, type: "text" })),
    Object.fromEntries(ids.map((id) => [`${id}.text`, paragraph.repeat(15)])),
  ];
}

function review(page: Page): Locator {
  return page.getByRole("dialog", { name: "Publish Booking confirmed?" });
}

async function openReview(page: Page): Promise<Locator> {
  const workspace = /\/w\/([^/]+)/.exec(page.url())![1]!;
  await page.goto(`/w/${workspace}/templates/${template}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Booking confirmed");
  await openEmailPublish(page, "Booking confirmed");
  const list = review(page).getByRole("region", { name: "Ready to send?" });
  await expect(list).toBeVisible();
  await expect(list).not.toContainText("Checking links");
  return list;
}

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`at ${String(viewport.width)} px, an email Gmail would cut off is a suggestion, and it publishes`, async ({
    page,
  }) => {
    const [elements, texts] = longEmail();
    await signIn(page, await seed(elements, texts));
    await page.setViewportSize(viewport);

    const list = await openReview(page);
    await expect(list.getByRole("group", { name: "Fix before publishing" })).toHaveCount(0);
    const worth = list.getByRole("group", { name: "Suggestions" });
    await expect(worth).toContainText(
      /Gmail will cut this email off: it is \d+ KB, and Gmail shows about 102 KB of an email and hides the rest behind "View entire message"\. Remove some blocks or split it into two emails\./,
    );
    // The dialog fits the window: nothing scrolls sideways.
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    if (SHOTS) {
      await worth.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/size-warning-${String(viewport.width)}.png` });
    }

    const confirm = review(page).getByRole("button", { name: "Publish Booking confirmed" });
    await expect(confirm).toBeEnabled();
    await mouseClick(page, confirm);
    await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText(
      "Booking confirmed is live",
    );
  });
}

test("a block's text no block uses isn't listed under the email's preview", async ({ page }) => {
  const person = await seed([{ id: "el_hi", type: "text" }], {
    "el_hi.text": "<p>Hello from the harbour</p>",
  });
  // Text of a block that isn't in the design (as an older design or an API client left it).
  await asPerson(
    person,
    person.workspaces.Harbour!,
    "PUT",
    `/v1/templates/${template}/slots/el_gone.text/en-US`,
    { value: "<p>Old words</p>" },
  );
  await signIn(page, person);
  await page.setViewportSize({ width: 1280, height: 900 });
  const workspace = /\/w\/([^/]+)/.exec(page.url())![1]!;
  await page.goto(`/w/${workspace}/templates/${template}`);
  const designer = page.getByRole("region", { name: "Email designer" });
  await mouseClick(
    page,
    designer.getByRole("group", { name: "Preview width" }).getByRole("button", { name: "Inbox" }),
  );
  await page.waitForLoadState("networkidle");
  await expect(
    page.frameLocator('iframe[title="The opened email, in dark mode"]').getByText("Hello from"),
  ).toBeVisible();

  await expect(page.getByText(/design it no longer uses|isn't (placed|used)|el_gone/)).toHaveCount(
    0,
  );
});
