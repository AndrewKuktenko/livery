import { expect, test, type Locator, type Page } from "@playwright/test";
import { asPerson, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { mouseClick, openTemplateNamed } from "./ui.ts";

/**
 * The Brand asked for inline (spec #50, story 4, #73): an empty Logo block asks for the logo in
 * its properties and saves it to Brand, and a button in the Brand's colour asks for that colour
 * while the Brand has none of its own. Driven with the real mouse.
 */

test.use({ viewport: { width: 1280, height: 1000 } });

const SHOTS = process.env.LIVERY_E2E_SHOTS;

/** A 1×1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

function designer(page: Page): Locator {
  return page.getByRole("region", { name: "Email designer" });
}

function body(page: Page): Locator {
  return designer(page).getByRole("list", { name: "Email", exact: true });
}

function properties(page: Page): Locator {
  return designer(page).getByRole("region", { name: "Properties" });
}

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Your booking", body: "<p>Booked</p>" },
};

/** Someone who signed up and made Welcome from its Starter in the editor; no Brand yet. */
async function withWelcome(): Promise<{ person: SeededPerson; workspaceId: string }> {
  const person = await seedPerson({ Acme: booking });
  const workspaceId = person.workspaces.Acme!;
  const made = await asPerson(person, workspaceId, "PUT", "/v1/templates/welcome", {
    schema: { type: "object", properties: {} },
    sample: {},
    source: "editor",
    name: "Welcome",
    starter: "welcome",
  });
  expect(made.status).toBe(200);
  return { person, workspaceId };
}

async function themeValue(person: SeededPerson, workspaceId: string, field: string) {
  const response = await asPerson(person, workspaceId, "GET", "/v1/theme");
  const { fields } = (await response.json()) as {
    fields: Record<string, { value: string; source: string }>;
  };
  return fields[field];
}

test("an empty Logo block asks for the logo: uploaded there, it's the Brand's and shows at once", async ({
  page,
}) => {
  const { person, workspaceId } = await withWelcome();
  await signIn(page, person);
  await openTemplateNamed(page, "welcome");
  await page.waitForLoadState("networkidle");

  // The canvas says where to add it; clicking it opens its properties.
  const logo = body(page).getByRole("button", { name: "Logo", exact: true });
  await expect(logo.getByTestId("logo-placeholder")).toContainText("Click to add it");
  await mouseClick(page, logo);
  const ask = properties(page).getByRole("region", { name: "Add your logo" });
  await expect(ask).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/inline-logo-ask.png` });

  const chooser = page.waitForEvent("filechooser");
  await mouseClick(page, ask.getByRole("button", { name: "Upload your logo" }));
  await (await chooser).setFiles({ name: "maple-logo.png", mimeType: "image/png", buffer: PNG });

  // Saved to Brand at the Workspace, as a draft; the canvas shows it and the ask is gone.
  await expect
    .poll(async () => (await themeValue(person, workspaceId, "logoUrl"))?.source)
    .toBe("workspace");
  await expect(logo.getByTestId("logo-placeholder")).toHaveCount(0);
  await expect(logo.locator("img")).toBeVisible();
  await expect(ask).toHaveCount(0);
  await expect(
    properties(page).getByRole("button", { name: "About Image" }),
  ).toHaveAccessibleDescription(/Your Brand logo is the one on the Brand page/);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/inline-logo-done.png` });
});

test("a button in the Brand's colour asks for it while the Brand has none of its own", async ({
  page,
}) => {
  const { person, workspaceId } = await withWelcome();
  await signIn(page, person);
  await openTemplateNamed(page, "welcome");
  await page.waitForLoadState("networkidle");

  await mouseClick(
    page,
    body(page)
      .getByRole("button", { name: /^Button/ })
      .first(),
  );
  const ask = properties(page).getByRole("region", { name: "Choose your Primary colour" });
  await expect(ask).toBeVisible();
  await ask.getByLabel("Primary colour", { exact: true }).fill("#7a2e8c");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/inline-colour-ask.png` });
  await mouseClick(page, ask.getByRole("button", { name: "Use this colour" }));

  await expect
    .poll(async () => (await themeValue(person, workspaceId, "primaryColor"))?.value)
    .toBe("#7a2e8c");
  // Asked once: the button's own colour field is back, set to the Brand's.
  await expect(ask).toHaveCount(0);
  await expect(properties(page).getByText("Button colour", { exact: true })).toBeVisible();
  await expect(body(page).getByTestId("button-face").first()).toHaveCSS(
    "background-color",
    "rgb(122, 46, 140)",
  );
});
