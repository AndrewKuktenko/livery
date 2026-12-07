import { expect, test } from "@playwright/test";

const SHOTS = process.env.LIVERY_E2E_SHOTS;

/**
 * Continue with Google and Continue with GitHub (docs/adr/0115). The suite's API has neither
 * provider's app, as development and self-hosting don't; the buttons are seen by answering the
 * page's question for the API.
 */

test("with no sign-in providers on, sign-in and sign-up offer only email", async ({ page }) => {
  for (const path of ["/sign-in", "/sign-up"]) {
    const asked = page.waitForResponse((response) =>
      response.url().endsWith("/v1/sign-in-options"),
    );
    await page.goto(path);
    expect(await (await asked).json()).toEqual({ providers: [] });
    await expect(page.getByLabel("Email")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Continue with/ })).toHaveCount(0);
  }
});

test("with Google and GitHub on, both pages offer them, and a refusal says what to do", async ({
  page,
}) => {
  await page.route("**/v1/sign-in-options", (route) =>
    route.fulfill({ json: { providers: ["google", "github"] } }),
  );
  await page.goto("/sign-up");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with GitHub" })).toBeVisible();

  await page.goto("/sign-in?redirect=/w/somewhere");
  const google = page.getByRole("button", { name: "Continue with Google" });
  await expect(google).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with GitHub" })).toBeVisible();

  // The provider's page is played by a redirect straight back: GitHub refused to join the
  // existing sign-in (docs/adr/0115), as the API's callback says.
  let started: unknown;
  await page.route("**/v1/auth/sign-in/social", async (route) => {
    started = route.request().postDataJSON();
    const origin = new URL(page.url()).origin;
    await route.fulfill({
      json: { url: `${origin}/sign-in?via=github&error=account_not_linked`, redirect: true },
    });
  });
  await page.getByRole("button", { name: "Continue with GitHub" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "That email already has a Livery sign-in. Sign in with an emailed link below first",
  );
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sign-in-providers.png`, fullPage: true });
  const origin = new URL(page.url()).origin;
  expect(started).toEqual({
    provider: "github",
    callbackURL: `${origin}/w/somewhere`,
    newUserCallbackURL: `${origin}/w/somewhere`,
    errorCallbackURL: `${origin}/sign-in?via=github&redirect=%2Fw%2Fsomewhere`,
    disableRedirect: true,
  });
});
