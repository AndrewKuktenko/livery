import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { linkIn, seedPerson } from "./seed.ts";
import { mouseClick, switcher } from "./ui.ts";

const SHOTS = process.env.LIVERY_E2E_SHOTS;

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

test("a new person signs up with their business's name, and lands in a Workspace of that name", async ({
  page,
}) => {
  const email = `new-${randomUUID().slice(0, 8)}@example.test`;
  const business = `Maple Court ${randomUUID().slice(0, 4)}`;
  await page.goto("/");
  await mouseClick(page, page.getByRole("link", { name: "Sign up" }));

  await expect(page.getByRole("heading", { name: "Sign up for Livery" })).toBeVisible();
  await mouseClick(page, page.getByLabel("Your name or your business's name", { exact: true }));
  await page.keyboard.type(business);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("correct horse battery staple");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sign-up.png`, fullPage: true });
  await mouseClick(page, page.getByRole("button", { name: "Sign up" }));

  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(switcher(page)).toHaveAccessibleName(`Workspace: ${business}. Switch`);
  // Their Account has the name too; its area is in the switcher.
  await mouseClick(page, switcher(page));
  await expect(
    page
      .getByRole("menu", { name: "Switch" })
      .getByRole("menuitemradio", { name: `${business} Every workspace and person` }),
  ).toBeVisible();
});

test("an operator signs in with a link emailed to them; the link works once", async ({ page }) => {
  const person = await seedPerson({ Acme: booking });
  await page.goto("/");
  await page.getByLabel("Email").fill(person.email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText(
    `We emailed a sign-in link to ${person.email}`,
  );

  const link = await linkIn(person.email, "Sign in to Livery");
  await page.goto(link);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav).toBeVisible();
  await expect(
    page.getByRole("main").getByRole("link", { name: /^Booking confirmed/ }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.goto(link);
  await expect(page.getByRole("alert")).toContainText("expired or was already used");
});

test("signing up and signing in each say what you agree to, with the terms and the privacy policy a click away", async ({
  page,
}) => {
  for (const [path, words] of [
    [
      "/sign-up",
      "By signing up you agree to Livery's Terms of service and have read the Privacy policy.",
    ],
    [
      "/sign-in",
      "By signing in you agree to Livery's Terms of service and have read the Privacy policy.",
    ],
  ] as const) {
    await page.goto(path);
    const agreement = page.getByText(words);
    await expect(agreement).toBeVisible();
    // Each opens beside the form, so what was typed stays.
    const terms = agreement.getByRole("link", { name: "Terms of service" });
    await expect(terms).toHaveAttribute("href", "https://liverymail.com/terms/");
    await expect(terms).toHaveAttribute("target", "_blank");
    const privacy = agreement.getByRole("link", { name: "Privacy policy" });
    await expect(privacy).toHaveAttribute("href", "https://liverymail.com/privacy/");
    await expect(privacy).toHaveAttribute("target", "_blank");
  }
});
