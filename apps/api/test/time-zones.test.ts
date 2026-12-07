/**
 * Dates render the same on every host (ADR 0031): the Liquid `date` filter and `format_date`
 * use the Theme's `timeZone` (UTC by default), never the process's own time zone.
 */
import { createLivery } from "liverymail";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const template = "booking.stay";
const data = { checkIn: "2026-01-01", paidAt: "2026-01-01T02:30:00Z" };

async function put(workspace: WorkspaceSession, path: string, body: unknown): Promise<void> {
  const response = await workspace.put(path, body);
  expect({ path, status: response.status }).toEqual({ path, status: 200 });
}

/** A Workspace whose `booking.stay` body prints `body`. */
async function workspaceWithBody(api: TestApi, body: string): Promise<WorkspaceSession> {
  const workspace = await api.createWorkspace("Acme");
  await put(workspace, `/v1/templates/${template}`, { schema: { type: "object" }, sample: data });
  const slots = `/v1/templates/${template}/slots`;
  await put(workspace, `${slots}/subject/en-US`, { value: "Your stay" });
  await put(workspace, `${slots}/body/en-US`, { value: body });
  return workspace;
}

async function publish(workspace: WorkspaceSession): Promise<void> {
  const response = await workspace.owner.post("/v1/publish");
  expect(response.status).toBe(201);
}

async function render(api: TestApi, workspace: WorkspaceSession, timeZone?: string) {
  const livery = createLivery({
    apiKey: await workspace.sdkKey(),
    baseUrl: BASE_URL,
    fetch: api.fetch,
    publicKeys: api.publicKeys,
    cacheDir: false,
  });
  try {
    return await livery.render({ template, data, timeZone });
  } finally {
    livery.close();
  }
}

const hostTimeZone = process.env.TZ;

/** Runs the rest of the test as if the host were in `timeZone`. */
function hostIn(timeZone: string): void {
  process.env.TZ = timeZone;
}

describe("time zones", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterEach(() => {
    if (hostTimeZone === undefined) delete process.env.TZ;
    else process.env.TZ = hostTimeZone;
  });
  afterAll(() => api.close());

  test("the date filter renders in UTC by default, whatever the host's time zone", async () => {
    const workspace = await workspaceWithBody(api, '<p>{{ paidAt | date: "%b %d, %Y %H:%M" }}</p>');
    await publish(workspace);

    hostIn("America/New_York");
    const email = await render(api, workspace);

    expect(email.html).toContain("Jan 01, 2026 02:30");
  });

  test("the Theme's timeZone sets the dates; without one they're in UTC", async () => {
    const body = '<p>{{ paidAt | date: "%b %d %H:%M" }} / {{ paidAt | format_date: "long" }}</p>';
    const utc = await workspaceWithBody(api, body);
    await publish(utc);
    expect((await render(api, utc)).html).toContain("Jan 01 02:30 / January 1, 2026");

    const pacific = await workspaceWithBody(api, body);
    await put(pacific, "/v1/theme/timeZone", { value: "America/Los_Angeles" });
    await publish(pacific);
    expect((await render(api, pacific)).html).toContain("Dec 31 18:30 / December 31, 2025");
  });

  test("the SDK's timeZone option overrides the Theme's for one render", async () => {
    const workspace = await workspaceWithBody(api, '<p>{{ paidAt | date: "%b %d %H:%M" }}</p>');
    await put(workspace, "/v1/theme/timeZone", { value: "America/Los_Angeles" });
    await publish(workspace);

    expect((await render(api, workspace, "Asia/Tokyo")).html).toContain("Jan 01 11:30");
    expect((await render(api, workspace)).html).toContain("Dec 31 18:30");
  });

  test("a date with no time shows as written in every time zone", async () => {
    const workspace = await workspaceWithBody(
      api,
      '<p>{{ checkIn | date: "%b %d, %Y" }} / {{ checkIn | format_date: "long" }}</p>',
    );
    await put(workspace, "/v1/theme/timeZone", { value: "America/New_York" });
    await publish(workspace);

    hostIn("Pacific/Honolulu");
    expect((await render(api, workspace)).html).toContain("Jan 01, 2026 / January 1, 2026");
  });

  test("preview shows dates in the Theme's time zone, or in the one the request names", async () => {
    const workspace = await workspaceWithBody(api, '<p>{{ paidAt | date: "%b %d %H:%M %Z" }}</p>');
    await put(workspace, "/v1/theme/timeZone", { value: "Asia/Tokyo" });
    hostIn("America/New_York");

    const themed = await workspace.post("/v1/preview", { template });
    expect(((await themed.json()) as { html: string }).html).toContain("Jan 01 11:30 Asia/Tokyo");

    const named = await workspace.post("/v1/preview", { template, timeZone: "Europe/London" });
    expect(((await named.json()) as { html: string }).html).toContain("Jan 01 02:30 Europe/London");

    const unknown = await workspace.post("/v1/preview", { template, timeZone: "Moon/Base" });
    expect(unknown.status).toBe(400);
  });
});

describe("the Theme's timeZone", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("is UTC until a level sets it, and refuses a value that isn't an IANA time zone", async () => {
    const workspace = await api.createWorkspace("Acme");
    const theme = (await (await workspace.get("/v1/theme")).json()) as {
      fields: Record<string, { value: string; source: string }>;
    };
    expect(theme.fields["timeZone"]).toEqual({ value: "UTC", source: "default" });

    for (const value of ["Mars/Olympus_Mons", "", "+05:00", "EST5EDT; DROP"]) {
      const response = await workspace.put("/v1/theme/timeZone", { value });
      expect({ value, status: response.status }).toEqual({ value, status: 400 });
      expect(await response.json()).toMatchObject({
        error: { code: "invalid_request", message: expect.stringContaining("IANA time zone") },
      });
    }
    expect((await workspace.put("/v1/theme/timeZone", { value: "Europe/Paris" })).status).toBe(200);
  });
});
