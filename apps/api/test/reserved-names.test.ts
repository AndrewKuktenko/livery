import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

async function put(workspace: WorkspaceSession, path: string, body: unknown) {
  return (await workspace.put(path, body)).status;
}

/**
 * Template keys, Slot names and external IDs become object keys inside the API, compile and the
 * bundle. Names JavaScript objects already have (`constructor`, `toString`, ...) must never reach
 * another Workspace's data, so they are refused at the contract (and records keyed by them have
 * no prototype, for anything stored before).
 */
describe("names objects already have", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("a Template key or Slot name that names an object property is refused", async () => {
    const workspace = await api.createWorkspace("Acme");
    const template = { schema: { type: "object" }, sample: {} };

    expect(await put(workspace, "/v1/templates/constructor", template)).toBe(400);
    expect(await put(workspace, "/v1/templates/welcome", template)).toBe(200);
    for (const slot of ["constructor", "toString", "valueOf", "hasOwnProperty"]) {
      expect(
        await put(workspace, `/v1/templates/welcome/slots/${slot}/en-US`, { value: "x" }),
      ).toBe(400);
    }
  });

  test("one Workspace's Slots never show up in another's preview, whatever the Template is called", async () => {
    const first = await api.createWorkspace("First");
    const second = await api.createWorkspace("Second");
    const template = { schema: { type: "object" }, sample: {} };
    for (const workspace of [first, second]) {
      expect(await put(workspace, "/v1/templates/welcome", template)).toBe(200);
    }
    expect(
      await put(first, "/v1/templates/welcome/slots/subject/en-US", { value: "First's subject" }),
    ).toBe(200);

    const slots = await second.get("/v1/templates/welcome/slots");
    expect(slots.status).toBe(200);
    expect(JSON.stringify(await slots.json())).not.toContain("First's subject");
  });
});
