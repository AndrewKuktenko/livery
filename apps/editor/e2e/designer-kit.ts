import { mkdirSync } from "node:fs";
import { expect, type FrameLocator, type Locator, type Page } from "@playwright/test";
import { asPerson, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { mouseClick, openTemplateNamed } from "./ui.ts";

/**
 * What the designer's specs for the card, paragraph spacing, a Box outside the card and rows
 * share (docs/adr/0088 to 0091): one seeded email with a design, and the canvas's parts.
 */

export const template = "booking.confirmed";
const booking = {
  template,
  schema: {
    type: "object",
    properties: { firstName: { type: "string" }, discount: { type: "string" } },
  },
  sample: { firstName: "Ada", discount: "SAVE10" },
  slots: { subject: "Your booking is confirmed", body: "<p>Hi {{ firstName }}</p>" },
};

export const DESKTOP = { width: 1280, height: 1400 };
export const PHONE = { width: 390, height: 844 };

/** Where the screens go, for a person to look at (set LIVERY_E2E_SHOTS to keep them). */
const SHOTS = process.env.LIVERY_E2E_SHOTS;
export async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled" });
}

/**
 * A person whose Workspace has one email with `elements` as its design, each Element's text in
 * `texts`, and `theme` set on its Brand (through the API: Brand's own page has its own specs).
 */
export async function seedDesign(
  elements: object[],
  texts: Record<string, string>,
  theme: Record<string, string> = {},
): Promise<SeededPerson> {
  const person = await seedPerson({ Harbour: booking });
  const api = (method: string, path: string, payload: unknown) =>
    asPerson(person, person.workspaces.Harbour!, method, path, payload);
  await api("PUT", `/v1/templates/${template}/body-design`, {
    design: { version: 1, elements },
  });
  for (const [slot, value] of Object.entries(texts)) {
    await api("PUT", `/v1/templates/${template}/slots/${slot}/en-US`, { value });
  }
  for (const [field, value] of Object.entries(theme)) {
    await api("PUT", `/v1/theme/${field}`, { value });
  }
  return person;
}

/** Signs `person` in at `viewport` and opens the email in the designer, settled. */
export async function openDesigner(
  page: Page,
  person: SeededPerson,
  viewport: { width: number; height: number } = DESKTOP,
): Promise<void> {
  await page.setViewportSize(DESKTOP);
  await signIn(page, person);
  await openTemplateNamed(page, template);
  await expect(card(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  if (viewport !== DESKTOP) await page.setViewportSize(viewport);
}

export function designer(page: Page): Locator {
  return page.getByRole("region", { name: "Email designer" });
}

/** The email's own list of blocks on the canvas. */
export function body(page: Page): Locator {
  return designer(page).getByRole("list", { name: "Email", exact: true });
}

/** The card the canvas draws the email on. */
export function card(page: Page): Locator {
  return designer(page).getByTestId("email-body");
}

export function properties(page: Page): Locator {
  return designer(page).getByRole("region", { name: "Properties" });
}

/** The palette's block named `name`. */
export function paletteItem(page: Page, name: string): Locator {
  return designer(page)
    .getByRole("region", { name: "Blocks" })
    .getByRole("button", { name, exact: true });
}

/** What the designer says on screen about the last thing done. */
export function said(page: Page, text: string | RegExp): Locator {
  return designer(page).locator("p[role=status]").filter({ hasText: text });
}

/** Selects the block named `name` with a click of the mouse. */
export async function selectBlock(page: Page, name: string | RegExp): Promise<void> {
  const block = body(page)
    .getByRole("button", { name, exact: typeof name === "string" })
    .first();
  await block.scrollIntoViewIfNeeded();
  await mouseClick(page, block);
}

export { pointAtBlockOf } from "./ui.ts";

/** Opens the selected block's Advanced, in Properties. */
export async function openAdvanced(page: Page): Promise<void> {
  const more = properties(page).locator("details").filter({ hasText: "Advanced" });
  if ((await more.getAttribute("open")) === null) await mouseClick(page, more.locator("summary"));
}

/** Waits for the design to be saved, so the Inbox view compiles what the canvas shows. */
export async function saved(page: Page): Promise<void> {
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
}

/** The designer's view switch: the canvas at a computer's or a phone's width, or the sent email. */
export async function showView(page: Page, view: "Desktop" | "Mobile" | "Inbox"): Promise<void> {
  // In a phone's window the canvas has one view, "Email", at the phone's own width.
  const phone = (page.viewportSize()?.width ?? 1280) < 640;
  const button = designer(page)
    .getByRole("group", { name: "Preview width" })
    .getByRole("button", { name: phone && view !== "Inbox" ? "Email" : view, exact: true });
  // In the middle of the window, clear of the page's sticky header (on a phone the switch can
  // sit right under it), and again if the page moved under the pointer meanwhile.
  await expect(async () => {
    await button.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await mouseClick(page, button);
    await expect(button).toHaveAttribute("aria-pressed", "true", { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
}

/** The email as it's sent, in the Inbox view: its frame, once the compiled email is in it. */
export async function sentEmail(page: Page, text: string): Promise<FrameLocator> {
  await showView(page, "Inbox");
  // The view shows the email it has, then compiles the drafts just saved and swaps it in: once
  // nothing is on its way, the frame holds the email as it is now.
  await page.waitForLoadState("networkidle");
  const frame = page.frameLocator('iframe[title="The opened email, in dark mode"]');
  await expect(frame.getByText(text).first()).toBeVisible();
  // The email from the last visit shows while the drafts as they are now compile: not that one.
  await expect(designer(page).locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(frame.getByText(text).first()).toBeVisible();
  return frame;
}

/**
 * The space, in pixels, between the bottom of the element holding `above` and the top of the
 * one holding `below` (each the innermost element with exactly that text), on the canvas or in
 * the sent email: both are measured the same way.
 */
export async function gapBetween(
  scope: Locator | FrameLocator,
  above: string,
  below: string,
): Promise<number> {
  const edge = (text: string, side: "top" | "bottom") =>
    scope
      .getByText(text, { exact: true })
      .first()
      .evaluate((element, which) => element.getBoundingClientRect()[which], side);
  return Math.round(((await edge(below, "top")) - (await edge(above, "bottom"))) * 10) / 10;
}

/** Drags with the mouse, as dnd-kit's pointer sensor needs: press, move a little, move, release. */
export async function drag(
  page: Page,
  source: Locator,
  target: Locator,
  where: "middle" | "end" | "hold" = "end",
): Promise<void> {
  await page.waitForLoadState("networkidle");
  // In the middle of the screen, away from the edges where dnd-kit scrolls the page.
  await target.evaluate((element) => element.scrollIntoView({ block: "center" }));
  let to = await target.boundingBox();
  for (let tries = 0; tries < 20; tries++) {
    await page.waitForTimeout(50);
    const again = await target.boundingBox();
    if (again && to && again.y === to.y && again.height === to.height) break;
    to = again;
  }
  const from = await source.boundingBox();
  if (!from || !to) throw new Error("Nothing to drag from or to");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 12, { steps: 4 });
  // To the target, as a person moves there; while something is dragged each list opens room at
  // its end to drop into, which moves what's under them, so once the target is still it's
  // measured again and aimed at as it's seen.
  const aim = (box: { y: number; height: number }) =>
    where === "middle" ? box.y + box.height / 2 : box.y + box.height - 8;
  await page.mouse.move(to.x + to.width / 2, aim(to), { steps: 12 });
  // (Only a list's end: a block aimed at moves aside as the list makes room, as it should.)
  if (where !== "middle") {
    for (let tries = 0; tries < 20; tries++) {
      await page.waitForTimeout(50);
      const again = await target.boundingBox();
      if (again && again.y === to.y && again.height === to.height) break;
      to = again ?? to;
    }
    await page.mouse.move(to.x + to.width / 2, aim(to), { steps: 4 });
  }
  // `hold`: still dragging, for what the canvas says before the drop.
  if (where === "hold") return;
  await page.mouse.up();
  // dnd-kit ignores a click for a moment after a drop; no hand clicks that fast.
  await page.waitForTimeout(100);
}

/** Whether the page scrolls sideways: nothing may be wider than the screen. */
export async function scrollsSideways(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}
