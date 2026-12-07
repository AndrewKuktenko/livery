/**
 * `GET /v1/drafts`: what the next publish would change, and who saved each change last (from
 * the audit log), so an operator reviews before publishing what are often other people's drafts.
 */
import type { Drafts } from "@livery/contract";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const SUBJECT = "templates/booking.confirmed/slots/subject/en-US";
const BODY = "templates/booking.confirmed/slots/body/fr";

async function expectStatus(response: Promise<Response>, status: number): Promise<unknown> {
  const settled = await response;
  const body: unknown = await settled.json().catch(() => undefined);
  expect({ status: settled.status, body }).toMatchObject({ status });
  return body;
}

describe("drafts", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function published(): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Acme");
    await expectStatus(
      workspace.put("/v1/templates/booking.confirmed", { schema: { type: "object" }, sample: {} }),
      200,
    );
    await expectStatus(workspace.put(`/v1/${SUBJECT}`, { value: "Booked" }), 200);
    await expectStatus(
      workspace.put("/v1/templates/booking.confirmed/slots/body/en-US", { value: "<p>Hi</p>" }),
      200,
    );
    await expectStatus(workspace.owner.post("/v1/publish"), 201);
    return workspace;
  }

  test("list what the next publish changes, with who saved each change last", async () => {
    const workspace = await published();
    const { keys } = (await expectStatus(workspace.get("/v1/keys"), 200)) as {
      keys: { keyId: string }[];
    };
    await expectStatus(workspace.put(`/v1/${BODY}`, { value: "<p>Hi</p>" }), 200);
    await expectStatus(workspace.owner.put(`/v1/${SUBJECT}`, { value: "Confirmed" }), 200);
    await expectStatus(workspace.owner.put("/v1/theme/footer", { value: "N" }), 200);
    const editor = await workspace.addMember("editor");

    const drafts = (await expectStatus(editor.get("/v1/drafts"), 200)) as Drafts;

    expect(drafts.publishedVersion).toBe(1);
    expect(drafts.changes).toMatchObject({
      added: [BODY, "theme/footer"],
      changed: [SUBJECT],
      removed: [],
    });
    expect(drafts.changes.values[SUBJECT]).toEqual({ before: "Booked", after: "Confirmed" });
    const owner = workspace.owner.memberId;
    const at = expect.stringMatching(/^\d{4}-\d\d-\d\dT/);
    expect(drafts.writers).toEqual({
      [BODY]: { memberId: owner, keyId: keys[0]!.keyId, at },
      [SUBJECT]: { memberId: owner, keyId: null, at },
      "theme/footer": { memberId: owner, keyId: null, at },
    });
    // Every draft, changed or not, by path.
    expect(drafts.values).toMatchObject({
      [SUBJECT]: "Confirmed",
      "theme/footer": "N",
    });
  });

  test("before the first publish, what changed from the starting point is added; an SDK key can't read drafts", async () => {
    const workspace = await api.createWorkspace("Acme");
    await expectStatus(workspace.put("/v1/theme/footer", { value: "Hello" }), 200);
    const sdk = workspace.withKey(await workspace.owner.createKey("send"));

    const drafts = (await expectStatus(workspace.get("/v1/drafts"), 200)) as Drafts;

    expect(drafts.publishedVersion).toBeNull();
    expect(drafts.changes.added).toEqual(["theme/footer"]);
    expect((await sdk.get("/v1/drafts")).status).toBe(403);
  });
});
