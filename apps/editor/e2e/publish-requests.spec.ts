import { WORKSPACE_HEADER } from "@livery/contract";
import { expect, test, type Page } from "@playwright/test";
import { apiUrl, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { goTo, showDeveloperDetails } from "./ui.ts";

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};
const BODY = "/v1/templates/booking.confirmed/slots/body/en-US";

/** The seeded person's API calls: signed in, or as an agent with a CLI key they made. */
async function workspaceApi(person: SeededPerson, workspace: string) {
  const { cookie } = person;
  const workspaceId = person.workspaces[workspace]!;
  const send = async (method: string, path: string, body?: unknown, key?: string) => {
    const response = await fetch(new URL(path, apiUrl), {
      method,
      headers: {
        "content-type": "application/json",
        origin: apiUrl,
        ...(key ? { authorization: `Bearer ${key}` } : { cookie, [WORKSPACE_HEADER]: workspaceId }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    expect(response.ok, `${method} ${path}: ${await response.clone().text()}`).toBe(true);
    return response.json() as Promise<Record<string, unknown>>;
  };
  const created = await send("POST", "/v1/keys", { kind: "developer", name: "claude-agent" });
  const agentKey = created.key as string;
  return {
    send,
    /** Calls as the agent, with the CLI key `claude-agent`. */
    agent: (method: string, path: string, body?: unknown) => send(method, path, body, agentKey),
  };
}

async function openPublishRequests(page: Page): Promise<void> {
  await goTo(page, "Publish requests");
  await expect(page.getByRole("heading", { name: "Publish requests", level: 1 })).toBeVisible();
}

test("an Owner reviews an agent's publish request in the dashboard and approves it, which publishes it", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  const acme = await workspaceApi(person, "Acme");
  await acme.send("POST", "/v1/publish");
  await acme.agent("PUT", BODY, { value: "<p>Welcome, {{ firstName }}</p>" });
  await acme.agent("POST", "/v1/publish-requests", { note: "Greets guests by name" });

  await signIn(page, person);
  await openPublishRequests(page);

  const request = page.getByRole("article").filter({ hasText: "Greets guests by name" });
  await expect(request).toContainText("Waiting for approval");
  await expect(request).toContainText("Op, using key claude-agent");
  const changed = request.getByRole("list", { name: "Changed" }).getByRole("listitem");
  await expect(changed).toContainText("Booking confirmed: Main text");
  await expect(changed.getByRole("definition").first()).toHaveText("Hi Ada");
  await expect(changed.getByRole("definition").last()).toHaveText("Welcome, Ada");

  await request.getByRole("button", { name: "Approve and publish" }).click();
  await expect(request).toContainText("Approved");
  await expect(request).toContainText("Published as Version 2");
  await expect(request.getByRole("button", { name: "Approve and publish" })).toHaveCount(0);

  await goTo(page, "Versions");
  await expect(page.getByRole("article", { name: "Version 2" })).toContainText("(you)");
  expect(await acme.send("GET", "/v1/bundle")).toMatchObject({ version: 2 });
});

test("an Owner flags a Template critical and lets agents publish; a critical change still waits, and they reject it with a reason", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  const acme = await workspaceApi(person, "Acme");
  await acme.send("POST", "/v1/publish");
  await signIn(page, person);
  await openPublishRequests(page);
  // The rule for agents is a developer's setting.
  await showDeveloperDetails(page);

  const agentsMayPublish = page.getByRole("checkbox", {
    name: "Let AI assistants and scripts publish without approval",
  });
  await expect(agentsMayPublish).not.toBeChecked();
  await agentsMayPublish.check();
  await expect(agentsMayPublish).toBeChecked();
  const critical = page
    .getByRole("group", { name: "Emails only people publish" })
    .getByRole("checkbox", { name: "booking.confirmed" });
  await critical.check();
  await expect(critical).toBeChecked();
  // Stored once its save has landed: the box ticks at once, the save follows.
  await expect
    .poll(() => acme.send("GET", "/v1/settings"))
    .toEqual({
      agentsMayPublish: true,
    });

  await acme.agent("PUT", BODY, { value: "<p>Click here, {{ firstName }}</p>" });
  const asked = await acme.agent("POST", "/v1/publish-requests", { note: "Shorter body" });
  expect(asked).toMatchObject({ status: "pending", criticalTemplates: ["booking.confirmed"] });

  await page.reload();
  const request = page.getByRole("article").filter({ hasText: "Shorter body" });
  await expect(request).toContainText(
    "This changes Booking confirmed, an email only people publish",
  );
  await request.getByRole("button", { name: "Decline" }).click();
  await request.getByLabel("Note for them (optional)").fill("Keep the old copy");
  await request.getByRole("button", { name: "Decline request" }).click();

  await expect(request).toContainText("Declined");
  await expect(request).toContainText("Keep the old copy");
  expect(await acme.agent("GET", "/v1/publish-requests")).toMatchObject({
    requests: [{ status: "rejected", reason: "Keep the old copy" }],
  });
  expect(await acme.send("GET", "/v1/bundle")).toMatchObject({ version: 1 });
});

const isRequestList = (url: URL) => url.pathname === "/v1/publish-requests";

test("when the requests can't be loaded, the page says so and retries", async ({ page }) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await page.route(isRequestList, (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "internal", message: "Internal error" } }),
    }),
  );
  await openPublishRequests(page);

  const failure = page.getByRole("alert").filter({ hasText: "Couldn't load publish requests" });
  await expect(failure).toContainText("Internal error");
  await expect(page.getByText("Nothing is waiting for approval.")).toHaveCount(0);

  await page.unroute(isRequestList);
  await failure.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Nothing is waiting for approval.")).toBeVisible();
  await expect(failure).toHaveCount(0);
});

test("a request shows the agent's changes apart from other drafts, names what makes it critical, and rejecting discards the agent's", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  const acme = await workspaceApi(person, "Acme");
  await acme.send("POST", "/v1/publish");
  await acme.send("PUT", "/v1/templates/booking.confirmed/critical", { critical: true });
  await acme.agent("PUT", BODY, { value: "<p>Free parking, {{ firstName }}</p>" });
  // Someone else's draft, signed in, which the request includes all the same.
  await acme.send("PUT", "/v1/theme/footer", { value: "Acme Ltd" });
  await acme.agent("POST", "/v1/publish-requests", { note: "Mention free parking" });

  await signIn(page, person);
  await openPublishRequests(page);
  const request = page.getByRole("article").filter({ hasText: "Mention free parking" });
  const mine = request.getByRole("region", { name: "From this assistant or script" });
  const others = request.getByRole("region", { name: "Other drafts" });
  await expect(mine).toContainText("Booking confirmed: Main text");
  await expect(mine).not.toContainText("Brand: Footer");
  await expect(others).toContainText("Brand: Footer");
  await expect(request).toContainText("Approving publishes every draft listed here");
  await expect(request).toContainText(
    "The change that does it: Brand: Footer text; Booking confirmed: Main text",
  );

  await request.getByRole("button", { name: "Decline" }).click();
  const discard = request.getByRole("checkbox", { name: "Discard the changes in this request" });
  await expect(discard).toBeChecked();
  await request.getByRole("button", { name: "Decline request" }).click();
  await expect(request).toContainText("Declined");

  const slots = (await acme.send("GET", "/v1/templates/booking.confirmed/slots")) as {
    locales: Record<string, Record<string, { value: string }>>;
  };
  expect(slots.locales["en-US"]!.body!.value).toBe("<p>Hi {{ firstName }}</p>");
});

test("the queue previews what approving a request publishes, and approving it publishes it", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  const acme = await workspaceApi(person, "Acme");
  await acme.send("POST", "/v1/publish");
  await acme.send("PUT", "/v1/templates/booking.confirmed/critical", { critical: true });
  await acme.agent("PUT", "/v1/theme/primaryColor", { value: "#b45309" });
  await acme.agent("POST", "/v1/publish-requests", { note: "A warmer colour" });

  await signIn(page, person);
  await openPublishRequests(page);
  const waiting = page.getByRole("list", { name: "Waiting for approval" }).getByRole("article");
  await expect(waiting).toHaveCount(1);
  const asked = waiting.filter({ hasText: "A warmer colour" });
  await expect(asked).toContainText("AI assistant or script");
  await expect(asked).toContainText(
    "This changes Booking confirmed, an email only people publish, so only a person can publish it.",
  );
  await expect(asked).toContainText("Brand: Primary colour");
  // The preview shows what approving publishes: the requested drafts.
  await asked.getByText("Preview", { exact: true }).click();
  await expect
    .poll(() =>
      asked
        .getByTitle("Preview of booking.confirmed as approving publishes it")
        .getAttribute("srcdoc"),
    )
    .toContain("#b45309");

  await asked.getByRole("button", { name: "Approve and publish" }).click();
  const decided = page.getByRole("list", { name: "Decided" }).getByRole("article");
  await expect(decided.filter({ hasText: "A warmer colour" })).toContainText(
    "Published as Version 2",
  );
  expect(await acme.send("GET", "/v1/drafts")).toMatchObject({
    publishedVersion: 2,
    changes: { added: [], changed: [], removed: [] },
  });
});

test("a request whose email can't be previewed says why in the editor's words, never as the compiler does", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  const acme = await workspaceApi(person, "Acme");
  await acme.send("POST", "/v1/publish");
  await acme.send("PUT", "/v1/templates/booking.confirmed/critical", { critical: true });
  await acme.agent("PUT", "/v1/theme/primaryColor", { value: "#b45309" });
  await acme.agent("POST", "/v1/publish-requests", { note: "A warmer colour" });

  await signIn(page, person);
  // The API refuses the preview as the compiler words it.
  await page.route(
    (url) => /^\/v1\/publish-requests\/[^/]+\/preview$/.test(url.pathname),
    (route) =>
      route.fulfill({
        status: 422,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: "missing_default_locale",
            message:
              'Template "booking.confirmed" has no en-US value for Slot "preheader" (written in fr). Every Slot needs one: it is where every locale falls back to.',
          },
        }),
      }),
  );
  await openPublishRequests(page);
  const asked = page
    .getByRole("list", { name: "Waiting for approval" })
    .getByRole("article")
    .filter({ hasText: "A warmer colour" });
  await asked.getByText("Preview", { exact: true }).click();
  await expect(asked.getByRole("alert")).toContainText(
    "This request's email can't be shown: The preview text is written in French and not in English. Write the English, or remove the French.",
  );
  await expect(asked.getByRole("alert")).not.toContainText(/en-US|Slot|\(written in/);
});
