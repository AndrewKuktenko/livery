import { expect, test, type Page } from "@playwright/test";
import { apiUrl, asPerson, seedPerson, type SeededPerson } from "./seed.ts";
import { goTo, showDeveloperDetails } from "./ui.ts";

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

async function signIn(page: Page, person: SeededPerson): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password", { exact: true }).fill(person.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
}

/** Calls the API with a CLI key, as an agent would. */
async function asAgent(key: string, method: string, path: string, body?: unknown) {
  const response = await fetch(new URL(path, apiUrl), {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  expect(response.ok, `${method} ${path}: ${await response.clone().text()}`).toBe(true);
  return response;
}

test("an Owner reviews what an agent changed in the audit log, in plain words, and filters agents from people", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  const workspaceId = person.workspaces.Acme!;
  const created = await asPerson(person, workspaceId, "POST", "/v1/keys", {
    kind: "developer",
    name: "claude-agent",
  });
  const { key } = (await created.json()) as { key: string };
  await asPerson(person, workspaceId, "PUT", "/v1/theme/footer", { value: "Harbour footer" });
  await asAgent(key, "PUT", "/v1/theme/footer", { value: "Agent footer" });
  await asPerson(person, workspaceId, "PATCH", "/v1/workspace", { name: "Acme Hotels" });

  await signIn(page, person);
  await goTo(page, "Audit log");
  await expect(page.getByRole("heading", { name: "Audit log", level: 1 })).toBeVisible();

  const events = page.getByRole("list", { name: "Audit events" }).getByRole("listitem");
  await expect(events.filter({ hasText: "Renamed the workspace to Acme Hotels" })).toHaveCount(1);
  const byAgent = events.filter({ hasText: "using key claude-agent" });
  await expect(byAgent).toHaveCount(1);
  await expect(byAgent).toContainText("Changed the Brand's footer");
  await expect(byAgent.getByRole("definition")).toHaveText(["Harbour footer", "Agent footer"]);
  // The request itself is for developers.
  await expect(byAgent).not.toContainText("/v1/theme/footer");
  await showDeveloperDetails(page);
  await byAgent.getByText("Request details").click();
  await expect(byAgent).toContainText("PUT /v1/theme/footer");
  await showDeveloperDetails(page, false);

  await page.getByLabel("Made by").selectOption({ label: "AI assistants and scripts" });
  await expect(events).toHaveCount(1);
  await expect(events).toContainText("using key claude-agent");

  await page.getByLabel("Made by").selectOption({ label: "People, signed in" });
  await expect(events.filter({ hasText: "using key" })).toHaveCount(0);
  await expect(events.filter({ hasText: "Changed the Brand's footer" })).toContainText("signed in");
});
