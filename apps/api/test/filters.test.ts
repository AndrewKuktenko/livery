/**
 * Livery's own Liquid filters (spec #1, Modules › render): dates and money, formatted for the
 * locale the email is written in. They are on the publish allowlist and run in the SDK.
 */
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const template = "order.paid";
// `startsAt` is 02:00 on a Friday in UTC, 21:00 on the Thursday in New York.
const data = { total: 1234.5, paidAt: "2026-05-12T09:30:00Z", startsAt: "2026-11-13T02:00:00Z" };

async function put(workspace: WorkspaceSession, path: string, body: unknown): Promise<void> {
  const response = await workspace.put(path, body);
  expect({ path, status: response.status }).toEqual({ path, status: 200 });
}

async function render(api: TestApi, workspace: WorkspaceSession, locale?: string) {
  const livery = createLivery({
    apiKey: await workspace.sdkKey(),
    baseUrl: BASE_URL,
    fetch: api.fetch,
    publicKeys: api.publicKeys,
    cacheDir: false,
  });
  try {
    return await livery.render({ template, locale, data });
  } finally {
    livery.close();
  }
}

describe("date and currency filters", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("format dates and amounts for the email's locale, in a given time zone", async () => {
    const workspace = await api.createWorkspace("Acme");
    await put(workspace, `/v1/templates/${template}`, { schema: { type: "object" }, sample: data });
    const slots = `/v1/templates/${template}/slots`;
    await put(workspace, `${slots}/subject/en-US`, {
      value: "Paid {{ total | format_currency: 'EUR' }}",
    });
    await put(workspace, `${slots}/body/en-US`, {
      value:
        "<p>{{ paidAt | format_date: 'long' }}</p><p>{{ paidAt | format_date: 'short', 'America/New_York' }}</p>",
    });
    await put(workspace, `${slots}/body/fr`, {
      value: "<p>{{ total | format_currency: 'EUR' }} le {{ paidAt | format_date: 'long' }}</p>",
    });

    const published = await workspace.owner.post("/v1/publish");
    expect(published.status).toBe(201);

    const english = await render(api, workspace);
    expect(english.subject).toBe("Paid €1,234.50");
    expect(english.html).toContain("May 12, 2026");
    expect(english.html).toContain("5/12/26");

    const french = await render(api, workspace, "fr-CA");
    expect(french.html).toMatch(/1\s234,50\s€ le 12 mai 2026/u);
  });

  test("format the weekday and the time of day for the locale, in the Theme's time zone", async () => {
    const workspace = await api.createWorkspace("Acme");
    await put(workspace, `/v1/templates/${template}`, { schema: { type: "object" }, sample: data });
    const slots = `/v1/templates/${template}/slots`;
    await put(workspace, `${slots}/subject/en-US`, { value: "Your event" });
    await put(workspace, `${slots}/body/en-US`, {
      value:
        "<p>{{ startsAt | format_date: 'weekday' }} at {{ startsAt | format_date: 'time' }}</p>" +
        "<p>In London: {{ startsAt | format_date: 'time', 'Europe/London' }}</p>",
    });
    await put(workspace, `${slots}/body/fr`, {
      value:
        "<p>{{ startsAt | format_date: 'weekday' }} à {{ startsAt | format_date: 'time' }}</p>",
    });
    await put(workspace, "/v1/theme/timeZone", { value: "America/New_York" });
    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);

    const english = await render(api, workspace);
    expect(english.html).toMatch(/Thursday at 9:00\sPM/u);
    expect(english.html).toMatch(/In London: 2:00\sAM/u);

    const french = await render(api, workspace, "fr");
    expect(french.html).toContain("jeudi à 21:00");
  });

  test("a date field reads as a date, from the date its example is or the time the app sends", async () => {
    // As the editor puts a date field in (docs/adr/0111): its example a calendar date, and the
    // app sending `new Date().toISOString()`, late on the 14th in New York (the 15th in UTC).
    const workspace = await api.createWorkspace("Acme");
    const key = "package.collected";
    await put(workspace, `/v1/templates/${key}`, {
      schema: {
        type: "object",
        properties: { pickedUpAt: { type: "string", format: "date", title: "Picked up" } },
      },
      sample: { pickedUpAt: "2026-11-14" },
    });
    const slots = `/v1/templates/${key}/slots`;
    await put(workspace, `${slots}/subject/en-US`, { value: "Your package" });
    await put(workspace, `${slots}/body/en-US`, {
      value: '<p>Picked up on {{ pickedUpAt | format_date: "long" }}.</p>',
    });
    await put(workspace, "/v1/theme/timeZone", { value: "America/New_York" });
    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);

    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      const sent = await livery.render({
        template: key,
        data: { pickedUpAt: "2026-11-15T02:58:03.123Z" },
      });
      expect(sent.html).toContain("Picked up on November 14, 2026.");
      const example = await livery.render({ template: key, data: { pickedUpAt: "2026-11-14" } });
      expect(example.html).toContain("Picked up on November 14, 2026.");
    } finally {
      livery.close();
    }
  });

  test("the date styles print the same as before", async () => {
    const workspace = await api.createWorkspace("Acme");
    await put(workspace, `/v1/templates/${template}`, { schema: { type: "object" }, sample: data });
    const slots = `/v1/templates/${template}/slots`;
    await put(workspace, `${slots}/subject/en-US`, { value: "Paid" });
    await put(workspace, `${slots}/body/en-US`, {
      value:
        "<p>{{ paidAt | format_date }}|{{ paidAt | format_date: 'short' }}|" +
        "{{ paidAt | format_date: 'medium' }}|{{ paidAt | format_date: 'long' }}|" +
        "{{ paidAt | format_date: 'full' }}|{{ paidAt | format_date: 'full', 'Pacific/Kiritimati' }}</p>",
    });
    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);

    expect((await render(api, workspace)).html).toContain(
      "May 12, 2026|5/12/26|May 12, 2026|May 12, 2026|Tuesday, May 12, 2026|Tuesday, May 12, 2026",
    );
  });

  test("an unknown currency or style fails the publish check, naming the problem", async () => {
    const workspace = await api.createWorkspace("Acme");
    await put(workspace, `/v1/templates/${template}`, { schema: { type: "object" }, sample: data });
    await put(workspace, `/v1/templates/${template}/slots/subject/en-US`, {
      value: "{{ total | format_currency: 'euros' }}",
    });

    const response = await workspace.owner.post("/v1/publish");

    expect(response.status).toBe(422);
    expect(await response.text()).toContain("currency");

    await put(workspace, `/v1/templates/${template}/slots/subject/en-US`, {
      value: "{{ paidAt | format_date: 'hour' }}",
    });
    const style = await workspace.owner.post("/v1/publish");
    expect(style.status).toBe(422);
    expect(await style.text()).toContain("short, medium, long, full, weekday or time");
  });
});
