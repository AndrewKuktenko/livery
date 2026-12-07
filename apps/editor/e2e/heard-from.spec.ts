import { expect, test } from "@playwright/test";
import { asPerson, seedPerson, signIn } from "./seed.ts";
import { mouseClick } from "./ui.ts";

/**
 * "How did you hear about Livery?" on Emails: asked of the Account's Owner once, kept with the
 * Account, and gone once answered or skipped, on every visit after. Driven with the mouse.
 */

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Your booking", body: "<p>Booked</p>" },
};

test.use({ viewport: { width: 1280, height: 800 } });

const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function heardFrom(owner: Awaited<ReturnType<typeof seedPerson>>, workspaceId: string) {
  const workspaces = (await (
    await asPerson(owner, workspaceId, "GET", "/v1/workspaces")
  ).json()) as {
    workspaces: { accountId: string }[];
  };
  const accountId = workspaces.workspaces[0]!.accountId;
  const read = await asPerson(owner, workspaceId, "GET", `/v1/accounts/${accountId}/heard-from`);
  return (await read.json()) as { source: string | null; detail: string | null };
}

test("an Owner answers with one click, and the question doesn't come back", async ({ page }) => {
  const owner = await seedPerson({ Stayline: booking }, { askHeardFrom: true });
  await signIn(page, owner);
  const question = page.getByRole("region", { name: "How did you hear about Livery?" });
  await expect(question).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/heard-from.png` });

  await mouseClick(page, question.getByRole("button", { name: "Hacker News" }));
  await expect(question).toBeHidden();
  // It goes at the click; the answer reaches the API just after.
  await expect
    .poll(() => heardFrom(owner, owner.workspaces.Stayline!))
    .toEqual({ source: "hacker_news", detail: null });

  await page.reload();
  await expect(page.getByRole("heading", { name: "Emails", level: 1 })).toBeVisible();
  await expect(question).toBeHidden();
});

test("Somewhere else asks where, and Skip is an answer too", async ({ page }) => {
  const owner = await seedPerson({ Stayline: booking }, { askHeardFrom: true });
  await signIn(page, owner);
  const question = page.getByRole("region", { name: "How did you hear about Livery?" });
  await mouseClick(page, question.getByRole("button", { name: "Somewhere else" }));
  await page.getByLabel("Where did you hear about Livery?").fill("A podcast");
  await mouseClick(page, question.getByRole("button", { name: "Send" }));
  await expect(question).toBeHidden();
  await expect
    .poll(() => heardFrom(owner, owner.workspaces.Stayline!))
    .toEqual({ source: "other", detail: "A podcast" });

  const skipper = await seedPerson({ Harbour: booking }, { askHeardFrom: true });
  await page.context().clearCookies();
  await signIn(page, skipper);
  await mouseClick(page, question.getByRole("button", { name: "Skip" }));
  await expect(question).toBeHidden();
  await expect
    .poll(() => heardFrom(skipper, skipper.workspaces.Harbour!))
    .toEqual({ source: "skipped", detail: null });
});
