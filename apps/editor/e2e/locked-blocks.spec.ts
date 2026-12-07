import { expect, test, type Locator, type Page } from "@playwright/test";
import { asPerson, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { pointAtBlockOf } from "./designer-kit.ts";
import { goTo } from "./ui.ts";

/**
 * Locked blocks (docs/adr/0067) stay locked whatever holds them (the final review's D1-D4): a
 * Workspace's Manager can't delete a block that holds a Locked one, nor a run of blocks with it,
 * nor move one into another column by taking a column away, nor put a section inside a Locked
 * one, nor replace one with a synced section. The editor says no at once, and the email never
 * ends up with a design the API refuses. Driven with the real mouse.
 */

test.use({ viewport: { width: 1280, height: 900 } });

const welcome = {
  template: "welcome",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Welcome" },
};

const text = (elementId: string) => ({ id: elementId, type: "text" });

/**
 * The Account's "Booking" email, published to Acme: an intro, a Locked section holding the legal
 * line, three columns whose third holds a Locked line, and a closing line.
 */
async function lockedBooking(): Promise<SeededPerson> {
  const owner = await seedPerson({ Acme: welcome });
  const listed = await asPerson(owner, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  const base = `/v1/accounts/${accounts[0]!.accountId}/common-templates`;
  const made = await asPerson(owner, "", "POST", base, { name: "Booking", starter: "blank" });
  const { id } = (await made.json()) as { id: string };
  await asPerson(owner, "", "PUT", `${base}/${id}/design`, {
    design: {
      version: 1,
      elements: [
        text("el_intro"),
        { id: "el_band", type: "section", children: [text("el_legal")] },
        {
          id: "el_cols",
          type: "columns",
          children: [[text("el_one")], [text("el_two")], [text("el_three")]],
        },
        text("el_close"),
      ],
    },
  });
  const words: Record<string, string> = {
    el_intro: "Thanks for booking",
    el_legal: "Legal small print",
    el_one: "Column one",
    el_two: "Column two",
    el_three: "Locked column",
    el_close: "See you soon",
  };
  for (const [element, value] of Object.entries(words)) {
    await asPerson(owner, "", "PUT", `${base}/${id}/texts/${element}.text`, { value });
  }
  await asPerson(owner, "", "PUT", `${base}/${id}/texts/subject`, { value: "Booked" });
  for (const element of ["el_band", "el_three"]) {
    await asPerson(owner, "", "PUT", `${base}/${id}/locks/${element}`);
  }
  await asPerson(owner, "", "POST", `${base}/${id}/publish`);
  // The copy reaches Acme in the background, with its locks.
  await expect
    .poll(async () => {
      const response = await asPerson(owner, owner.workspaces.Acme!, "GET", "/v1/templates");
      const { templates } = (await response.json()) as {
        templates: { name: string | null; common: { locked: string[] } | null }[];
      };
      return templates.find((t) => t.name === "Booking")?.common?.locked ?? [];
    })
    .toEqual(["el_band", "el_three"]);
  // Acme made it its own version already, so its edits here go without asking first.
  await asPerson(
    owner,
    owner.workspaces.Acme!,
    "PUT",
    "/v1/templates/booking/slots/subject/en-US",
    {
      value: "Booked!",
    },
  );
  return owner;
}

function body(page: Page): Locator {
  return page
    .getByRole("region", { name: "Email designer" })
    .getByRole("list", { name: "Email", exact: true });
}

function properties(page: Page): Locator {
  return page.getByRole("region", { name: "Properties" });
}

function block(page: Page, name: string): Locator {
  return body(page).getByRole("button", { name, exact: true });
}

async function openBooking(page: Page, owner: SeededPerson): Promise<void> {
  await signIn(page, owner);
  await goTo(page, "Emails");
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Booking/ })
    .click();
  await expect(block(page, 'Text "Locked column"')).toBeVisible();
  await page.waitForLoadState("networkidle");
}

/** The design stays as the Account locked it, and the email saved. */
async function stillLocked(page: Page): Promise<void> {
  await expect(block(page, 'Text "Legal small print"')).toBeVisible();
  await expect(block(page, 'Text "Locked column"')).toBeVisible();
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: /Not saved|Couldn't save/ })).toHaveCount(
    0,
  );
}

test("blocks that hold a Locked one can't be deleted, one or a run of them", async ({ page }) => {
  const owner = await lockedBooking();
  await openBooking(page, owner);

  await pointAtBlockOf(page, block(page, "3 columns"));
  await block(page, "3 columns").click();
  // Its bin on the canvas is greyed, saying why.
  const bin = page.getByTestId("move-handles").getByRole("button", { name: /^Delete 3 columns/ });
  await expect(bin).toBeDisabled();
  await expect(bin).toHaveAttribute("title", "It holds a locked block, so it can't be deleted");
  await expect(block(page, "3 columns")).toBeVisible();

  // A block that is Locked itself has no tools at all: nothing offers to delete it.
  await block(page, 'Text "Locked column"').click();
  await expect(page.getByTestId("move-handles")).toHaveCount(0);

  // A run from the intro to the columns, Shift-clicked: its Delete is greyed, with why.
  await block(page, 'Text "Thanks for booking"').click();
  await pointAtBlockOf(page, block(page, "3 columns"));
  await block(page, "3 columns").click({ modifiers: ["Shift"] });
  await expect(properties(page)).toContainText("3 blocks selected");
  await expect(properties(page).getByRole("button", { name: /^Delete these/ })).toBeDisabled();
  await expect(properties(page)).toContainText(/is among them, so they can't be deleted\./);
  await stillLocked(page);
});

test("taking a column away, which would move a Locked block, is refused", async ({ page }) => {
  const owner = await lockedBooking();
  await openBooking(page, owner);

  await pointAtBlockOf(page, block(page, "3 columns"));
  await block(page, "3 columns").click();
  await properties(page).getByLabel("Columns", { exact: true }).selectOption("2");
  await expect(
    page.getByText(/That would change, move or delete a block locked by .+, so it wasn't done\./),
  ).toBeVisible();
  await expect(block(page, "3 columns")).toBeVisible();
  await stillLocked(page);
});

test("a section added as a copy beside a block in a Locked one goes below the Locked one instead", async ({
  page,
}) => {
  const owner = await lockedBooking();
  await asPerson(owner, owner.workspaces.Acme!, "POST", "/v1/sections", {
    name: "Sign-off",
    content: {
      design: { version: 1, elements: [{ id: "el_sign", type: "text" }] },
      texts: { "el_sign.text": { "en-US": "The Booking team" } },
    },
  });
  await openBooking(page, owner);

  await block(page, 'Text "Legal small print"').click();
  await page
    .getByRole("region", { name: "Email designer" })
    .getByRole("region", { name: "Sections" })
    .getByRole("button", { name: "Sign-off" })
    .click();
  const add = page.getByRole("dialog", { name: 'Add "Sign-off"' });
  await expect(add.getByRole("switch", { name: "Keep in sync" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await add.getByRole("button", { name: "Add section" }).click();
  // Right below the Locked section, not inside it, and the designer says so.
  await expect(
    page.getByText(
      /is locked, so nothing can be added or moved into it\. "Sign-off" was added below .+ instead\./,
    ),
  ).toBeVisible();
  await expect(body(page).getByRole("listitem", { name: 'Text "The Booking team"' })).toBeVisible();
  await stillLocked(page);
});

test("blocks with a Locked one among them save as a copy, never replaced by a synced section", async ({
  page,
}) => {
  const owner = await lockedBooking();
  await openBooking(page, owner);

  await pointAtBlockOf(page, block(page, "3 columns"));
  await block(page, "3 columns").click();
  await block(page, 'Text "See you soon"').click({ modifiers: ["Shift"] });
  await properties(page).getByRole("button", { name: "Save as section" }).click();
  const save = page.getByRole("dialog", { name: "Save as section" });
  const sync = save.getByRole("switch", { name: "Keep in sync" });
  await expect(sync).toBeDisabled();
  await expect(save).toContainText("saved as a copy");
  await save.getByRole("textbox", { name: "Name" }).fill("Columns and close");
  await save.getByRole("button", { name: "Save section" }).click();
  await expect(save).toBeHidden();
  await expect(block(page, "3 columns")).toBeVisible();
  await stillLocked(page);
});
