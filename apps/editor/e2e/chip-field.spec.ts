import { expect, test, type Locator, type Page } from "@playwright/test";
import { asPerson, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { bodyHtml, bodyText, htmlOf, openTemplateNamed } from "./ui.ts";

const TEMPLATE = "booking.cancelled";

/** A subject with a variable in the middle of it. */
const MIDDLE = "Reservation {{ firstName }} has been cancelled";

/** Stayline, whose subject has a variable in it. */
async function seedStayline(subject = MIDDLE): Promise<SeededPerson> {
  return seedPerson({
    Stayline: {
      template: TEMPLATE,
      schema: { type: "object", properties: { firstName: { type: "string" } } },
      sample: { firstName: "Ada" },
      slots: { subject, body: "<p>Hi there</p>" },
    },
  });
}

/** Just inside the `offset`th letter of `word` in the field's own text (not a chip's): before it. */
function letterOf(field: Locator, word: string, offset: number) {
  return field.evaluate(
    (element, [text, at]) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const index = node.textContent!.indexOf(text);
        if (index < 0 || node.parentElement?.closest(".liquid-chip")) continue;
        const range = document.createRange();
        range.setStart(node, index + at);
        range.setEnd(node, index + at + 1);
        const box = range.getBoundingClientRect();
        return { x: box.x + 1, y: box.y + box.height / 2 };
      }
      throw new Error(`"${text}" isn't in the field`);
    },
    [word, offset] as const,
  );
}

async function storedSubject(person: SeededPerson): Promise<string | undefined> {
  const response = await asPerson(
    person,
    person.workspaces.Stayline!,
    "GET",
    `/v1/templates/${TEMPLATE}/slots`,
  );
  const slots = (await response.json()) as {
    locales: Record<string, Record<string, { value: string; source: string }>>;
  };
  return slots.locales["en-US"]?.subject?.value;
}

async function openSubject(page: Page, person: SeededPerson) {
  await signIn(page, person);
  await openTemplateNamed(page, TEMPLATE);
  const subject = page.getByLabel("Subject", { exact: true });
  await expect(subject).toContainText("Reservation");
  return subject;
}

test("a word in a subject with a variable is replaced by typing over it, and the variable stays", async ({
  page,
}) => {
  const person = await seedStayline();
  const subject = await openSubject(page, person);
  const word = await letterOf(subject, "cancelled", 3);
  await page.mouse.dblclick(word.x, word.y);
  await page.keyboard.type("confirmed");
  await expect(subject).toHaveText("Reservation Ada has been confirmed");
  await expect
    .poll(() => storedSubject(person))
    .toBe("Reservation {{ firstName }} has been confirmed");

  // A double-click on the variable puts the cursor beside it: typing never goes inside it.
  await subject.locator(".liquid-chip").dblclick();
  await page.keyboard.type("!");
  await expect(subject.locator(".liquid-chip")).toHaveText("Ada");
  await expect.poll(() => storedSubject(person)).toMatch(/\{\{ firstName \}\}/);

  // Typing over text with the variable in it keeps the variable, after what was typed.
  const from = await letterOf(subject, "Reservation", 7);
  const to = await letterOf(subject, "been", 0);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.type("tion ");
  await expect(subject.locator(".liquid-chip")).toHaveCount(1);
  await expect.poll(() => storedSubject(person)).toBe("Reservation {{ firstName }}been confirmed");
});

test("Undo and Redo work in the subject and the body", async ({ page }) => {
  const person = await seedStayline();
  const subject = await openSubject(page, person);
  await subject.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" today");
  await expect(subject).toHaveText("Reservation Ada has been cancelled today");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(subject).toHaveText("Reservation Ada has been cancelled");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(subject).toHaveText("Reservation Ada has been cancelled today");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => storedSubject(person)).toBe(MIDDLE);

  // The body.
  const body = await bodyText(page);
  await body.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" and welcome");
  await expect(body).toHaveText("Hi there and welcome");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(body).toHaveText("Hi there");
  await page.keyboard.press("ControlOrMeta+y");
  await expect(body).toHaveText("Hi there and welcome");
});

test('typing "a " before a variable chip and after it keeps each space, and the cursor stays put', async ({
  page,
}) => {
  const person = await seedStayline("Booking cancelled, {{ firstName }}");
  await signIn(page, person);
  await openTemplateNamed(page, TEMPLATE);
  const subject = page.getByLabel("Subject", { exact: true });
  await expect(subject).toContainText("Booking cancelled");
  const stored = async () => {
    const response = await asPerson(
      person,
      person.workspaces.Stayline!,
      "GET",
      `/v1/templates/${TEMPLATE}/slots`,
    );
    const slots = (await response.json()) as {
      locales: Record<string, Record<string, { value: string }>>;
    };
    return slots.locales["en-US"]?.subject?.value;
  };

  // Before the chip: the caret at the end, one step left, over the chip.
  await subject.click();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("a ");
  await expect(subject).toHaveText("Booking cancelled, a Ada");
  await expect.poll(stored).toBe("Booking cancelled, a {{ firstName }}");

  // After it.
  await page.keyboard.press("End");
  await page.keyboard.type(" a b");
  await expect(subject).toHaveText("Booking cancelled, a Ada a b");
  await expect.poll(stored).toBe("Booking cancelled, a {{ firstName }} a b");
});

test("in the middle of a subject, a click just before or after a chip types there, and the arrow keys step over it as one", async ({
  page,
}) => {
  const person = await seedStayline();
  const subject = await openSubject(page, person);
  const chip = subject.locator(".liquid-chip");
  await expect(chip).toHaveText("Ada");
  // The words as shown, a no-break space read as a space.
  const shown = async () => ((await subject.textContent()) ?? "").replaceAll(" ", " ");

  let box = (await chip.boundingBox())!;
  await page.mouse.click(box.x + box.width + 1, box.y + box.height / 2);
  await page.keyboard.type("X");
  await expect.poll(shown).toBe("Reservation AdaX has been cancelled");
  await page.keyboard.press("Backspace");

  box = (await chip.boundingBox())!;
  await page.mouse.click(box.x - 1, box.y + box.height / 2);
  await page.keyboard.type("Y");
  await expect.poll(shown).toBe("Reservation YAda has been cancelled");
  // One ArrowRight goes past the chip; two ArrowLeft come back before it.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("Z");
  await expect.poll(shown).toBe("Reservation YAdaZ has been cancelled");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("W");
  await expect.poll(shown).toBe("Reservation YWAdaZ has been cancelled");
  await expect
    .poll(() => storedSubject(person))
    .toBe("Reservation YW{{ firstName }}Z has been cancelled");

  // A click on the chip's right half puts the caret after it, its left half before it.
  box = (await chip.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.8, box.y + box.height / 2);
  await page.keyboard.type("R");
  box = (await chip.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height / 2);
  await page.keyboard.type("L");
  await expect.poll(shown).toBe("Reservation YWLAdaRZ has been cancelled");
  await expect(chip).toHaveCount(1);
});

/** An email with a date field, "Picked up", whose example is 2026-11-14. */
function packageEmail(body: string) {
  return {
    template: TEMPLATE,
    schema: {
      type: "object",
      properties: {
        firstName: { type: "string", title: "First name" },
        pickedUpAt: { type: "string", format: "date", title: "Picked up" },
      },
    },
    sample: { firstName: "Ada", pickedUpAt: "2026-11-14" },
    slots: { subject: "Your package", body },
  };
}

test("a field with a filter is a chip for its field that says the filter, and saves as written", async ({
  page,
}) => {
  const person = await seedPerson({
    Acme: {
      template: TEMPLATE,
      schema: { type: "object", properties: { firstName: { type: "string" } } },
      sample: { firstName: "Ada" },
      slots: {
        subject: "Hi",
        body: "<p>Welcome to {{ workspace.name | upcase }}, {{ firstName }}</p>",
      },
    },
  });
  await signIn(page, person);
  await openTemplateNamed(page, TEMPLATE);
  const body = await bodyText(page);
  const chip = body.locator(".liquid-chip").first();
  // The Workspace's name as the email prints it, never its Liquid.
  await expect(chip).toHaveText("ACME");
  await expect(chip).toHaveAttribute("title", "Name, in capitals: example ACME");
  await expect(body).not.toContainText("{{");

  // Its menu opens as any field's does, and says how it's shown.
  await chip.click();
  const menu = page.getByRole("menu", { name: "Field: Name" });
  await expect(menu).toBeVisible();
  await expect(menu).toContainText("Shown in capitals");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  await expect(await bodyHtml(page)).toHaveValue(
    "<p>Welcome to {{ workspace.name | upcase }}, {{ firstName }}</p>",
  );
});

test("a date field goes in as a date people read, in the style its menu sets", async ({ page }) => {
  const person = await seedPerson({ Acme: packageEmail("<p>Picked up on</p>") });
  await signIn(page, person);
  await openTemplateNamed(page, TEMPLATE);
  const body = await bodyText(page);
  await body.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" ");
  await page.getByTestId("format-bar").getByRole("button", { name: "Insert a field" }).click();
  await page
    .getByRole("menu", { name: "Fields" })
    .getByRole("menuitem", { name: "Insert Picked up" })
    .click();
  const chip = body.locator(".liquid-chip");
  await expect(chip).toHaveText("November 14, 2026");
  await expect(chip).toHaveAttribute("title", "Picked up, as a date: example November 14, 2026");

  // Its menu sets how the date reads.
  await chip.click();
  const menu = page.getByRole("menu", { name: "Field: Picked up" });
  await expect(
    menu.getByRole("menuitemradio", { name: "November 14, 2026", exact: true }),
  ).toBeChecked();
  await menu.getByRole("menuitemradio", { name: "Saturday, November 14, 2026" }).click();
  await expect(menu).toBeHidden();
  await expect(chip).toHaveText("Saturday, November 14, 2026");
  await expect(await htmlOf(page, "Text")).toHaveValue(
    '<p>Picked up on {{ pickedUpAt | format_date: "full" }}</p>',
  );
});

test("a date field written plainly is offered the date styles, and another field in its place drops them", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: packageEmail("<p>Picked up on {{ pickedUpAt }}</p>") });
  await signIn(page, person);
  await openTemplateNamed(page, TEMPLATE);
  const body = await bodyText(page);
  const chip = body.locator(".liquid-chip");
  await expect(chip).toHaveText("2026-11-14");

  await chip.click();
  let menu = page.getByRole("menu", { name: "Field: Picked up" });
  await expect(menu.getByRole("menuitemradio", { name: "2026-11-14" })).toBeChecked();
  await menu.getByRole("menuitemradio", { name: "November 14, 2026", exact: true }).click();
  await expect(chip).toHaveText("November 14, 2026");

  await chip.click();
  menu = page.getByRole("menu", { name: "Field: Picked up" });
  await menu.getByRole("menuitemradio", { name: "Change to First name" }).click();
  await expect(chip).toHaveText("Ada");
  await expect(await htmlOf(page, "Text")).toHaveValue("<p>Picked up on {{ firstName }}</p>");
});
