import type { AlertSummary } from "@livery/contract";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { BASE_URL, createTestApi, type TestApi } from "./harness.ts";

const limitError = {
  template: "booking.confirmed",
  version: 3,
  errorClass: "RenderLimitError",
  count: 2,
};

async function alerts(response: Response): Promise<AlertSummary[]> {
  return ((await response.json()) as { alerts: AlertSummary[] }).alerts;
}

/** "template version" for each summary, sorted. */
function templateAndVersion(summaries: AlertSummary[]): string[] {
  return summaries.map((a) => `${a.template} ${String(a.version)}`).toSorted();
}

describe("SDK alerts", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("are stored per Workspace, with counts summed per Template, Version and error class", async () => {
    const acme = await api.createWorkspace("Acme");
    const globex = await api.createWorkspace("Globex");

    const noBundle = { ...limitError, version: null, errorClass: "NoBundleError" };
    expect((await acme.post("/v1/alerts", { events: [limitError, noBundle] })).status).toBe(202);
    expect((await acme.post("/v1/alerts", { events: [{ ...limitError, count: 5 }] })).status).toBe(
      202,
    );

    const stored = await alerts(await acme.get("/v1/alerts"));
    const seen = { lastSeenAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) };
    expect(stored).toEqual(
      expect.arrayContaining([
        { ...limitError, count: 7, ...seen },
        { ...noBundle, ...seen },
      ]),
    );
    expect(stored).toHaveLength(2);
    expect(await alerts(await globex.get("/v1/alerts"))).toEqual([]);
  });

  test("counts that add up past 32 bits still sum", async () => {
    const workspace = await api.createWorkspace("Acme");
    const big = { ...limitError, count: 1_000_000_000 };
    expect((await workspace.post("/v1/alerts", { events: [big, big, big] })).status).toBe(202);

    const response = await workspace.get("/v1/alerts");

    expect(response.status).toBe(200);
    expect((await alerts(response))[0]!.count).toBe(3_000_000_000);
  });

  test("can be narrowed to one Template", async () => {
    const workspace = await api.createWorkspace("Acme");
    const welcome = { ...limitError, template: "welcome", errorClass: "MissingEntryError" };
    const older = { ...limitError, version: 2 };
    expect(
      (await workspace.post("/v1/alerts", { events: [limitError, welcome, older] })).status,
    ).toBe(202);

    expect(
      templateAndVersion(
        await alerts(await workspace.get("/v1/alerts?template=booking.confirmed")),
      ),
    ).toEqual(["booking.confirmed 2", "booking.confirmed 3"]);
    expect(await alerts(await workspace.get("/v1/alerts?template=nobody"))).toEqual([]);
  });

  test("an event with a field beyond Template, Version, error class and count is refused", async () => {
    const workspace = await api.createWorkspace("Acme");
    const response = await workspace.post("/v1/alerts", {
      events: [{ ...limitError, workspace: "maple-court" }],
    });
    expect(response.status).toBe(400);
  });

  test("an event carrying anything beyond the alert fields is refused, and nothing is stored", async () => {
    const workspace = await api.createWorkspace("Acme");

    for (const extra of [
      { data: { email: "ada@example.com" } },
      { message: "Ada's booking failed" },
    ]) {
      const response = await workspace.post("/v1/alerts", {
        events: [{ ...limitError, ...extra }],
      });
      expect(response.status).toBe(400);
    }
    const notAClassName = await workspace.post("/v1/alerts", {
      events: [{ ...limitError, errorClass: "ada@example.com" }],
    });
    expect(notAClassName.status).toBe(400);

    expect(await alerts(await workspace.get("/v1/alerts"))).toEqual([]);
  });

  test("an SDK's failed render reaches the Workspace's alerts, and its post carries no payload data", async () => {
    const workspace = await api.createWorkspace("Acme");
    const data = { firstName: "Ada", email: "ada@example.com" };
    const responses = [
      await workspace.put("/v1/templates/welcome", { schema: { type: "object" }, sample: data }),
      await workspace.put("/v1/theme/senderAddress", { value: "mail@acme.test" }),
      await workspace.put("/v1/templates/welcome/slots/subject/en-US", { value: "Hi" }),
      await workspace.put("/v1/templates/welcome/slots/body/en-US", {
        value: "<p>{{ firstName }}</p>",
      }),
      await workspace.owner.post("/v1/publish"),
    ];
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200, 201]);

    const sdkKey = await workspace.owner.createKey("send");
    expect(sdkKey.startsWith(`lv_live_send_${workspace.workspaceId}_`)).toBe(true);
    const alertBodies: string[] = [];
    const recording: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname === "/v1/alerts")
        alertBodies.push(await request.clone().text());
      return api.fetch(request);
    };
    const livery = createLivery({
      apiKey: sdkKey,
      baseUrl: BASE_URL,
      fetch: recording,
      publicKeys: api.publicKeys,
      cacheDir: false,
      adapter: { deliver: async () => ({}) },
    });
    for (const to of ["ada@example.com", "grace@example.com"]) {
      const result = await livery.send({ template: "farewell", data, to });
      expect(result).toMatchObject({ ok: false, stage: "render" });
    }
    livery.close();

    await vi.waitFor(async () => {
      expect(await alerts(await workspace.get("/v1/alerts"))).toEqual([
        {
          template: "farewell",
          version: 1,
          errorClass: "MissingEntryError",
          count: 2,
          lastSeenAt: expect.any(String),
        },
      ]);
    });
    expect(alertBodies).toHaveLength(1);
    expect(alertBodies[0]).not.toMatch(/Ada|grace|example\.com/);
  });

  test("need an API key", async () => {
    const response = await api.fetch("http://localhost/v1/alerts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ events: [limitError] }),
    });
    expect(response.status).toBe(401);
  });
});
