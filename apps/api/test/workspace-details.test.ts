/**
 * Workspace details (docs/adr/0056): every Slot reads the Workspace's name, address, phone, email
 * and website, and the fields its Account adds, as `workspace.<key>`. Each Workspace has its own
 * values, and they reach recipients when it publishes, like any draft.
 */
import type { DetailField, Drafts, WorkspaceDetails } from "@livery/contract";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  BASE_URL,
  createTestApi,
  type Caller,
  type TestApi,
  type WorkspaceSession,
} from "./harness.ts";

const template = "visit.reminder";

async function expectStatus(response: Promise<Response>, status: number): Promise<unknown> {
  const settled = await response;
  const text = await settled.text();
  expect({ status: settled.status, body: text }).toMatchObject({ status });
  return text ? (JSON.parse(text) as unknown) : undefined;
}

/** A Workspace, as its Account's Owner reaches it, and an SDK key there. */
interface Place {
  workspaceId: string;
  owner: Caller;
  sdkKey: string;
}

function placeOf(workspace: WorkspaceSession): Promise<Place> {
  return workspace.sdkKey().then((sdkKey) => ({
    workspaceId: workspace.workspaceId,
    owner: workspace.owner,
    sdkKey,
  }));
}

/** A second Workspace in `workspace`'s Account, made by its Owner. */
async function sibling(workspace: WorkspaceSession, name: string): Promise<Place> {
  const { workspaceId } = (await expectStatus(
    workspace.owner.post("/v1/workspaces", { name, accountId: workspace.accountId }),
    201,
  )) as { workspaceId: string };
  const owner = workspace.owner.in(workspaceId);
  const { key } = (await expectStatus(
    owner.post("/v1/keys", { kind: "send", mode: "live", name: "send" }),
    201,
  )) as { key: string };
  return { workspaceId, owner, sdkKey: key };
}

/** `visit.reminder` with this body, published. */
async function publishEmail(place: Place, body: string): Promise<void> {
  await expectStatus(
    place.owner.put(`/v1/templates/${template}`, {
      schema: { type: "object", properties: { firstName: { type: "string" } } },
      sample: { firstName: "Ada" },
    }),
    200,
  );
  const slots = `/v1/templates/${template}/slots`;
  await expectStatus(place.owner.put(`${slots}/subject/en-US`, { value: "See you soon" }), 200);
  await expectStatus(place.owner.put(`${slots}/body/en-US`, { value: body }), 200);
  await publish(place);
}

async function publish(place: Place, body?: unknown): Promise<{ checks: { check: string }[] }> {
  return (await expectStatus(place.owner.post("/v1/publish", body), 201)) as {
    checks: { check: string }[];
  };
}

async function render(api: TestApi, place: Place) {
  const livery = createLivery({
    apiKey: place.sdkKey,
    baseUrl: BASE_URL,
    fetch: api.fetch,
    publicKeys: api.publicKeys,
    cacheDir: false,
  });
  try {
    return await livery.render({ template, data: { firstName: "Ada" } });
  } finally {
    livery.close();
  }
}

function setDetails(place: Place, values: Record<string, string>) {
  return place.owner.patch("/v1/details", { values });
}

describe("Workspace details", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("an email reading workspace.phone renders each Workspace's own phone", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const harbor = await sibling(maple, "Harbor Lofts");
    const places = [await placeOf(maple), harbor];
    await expectStatus(setDetails(places[0]!, { phone: "+1 555 0100" }), 200);
    await expectStatus(setDetails(harbor, { phone: "+1 555 0199" }), 200);
    for (const place of places) {
      await publishEmail(
        place,
        "<p>Hi {{ firstName }}, call {{ workspace.name }} at {{ workspace.phone }}.</p>",
      );
    }

    expect((await render(api, places[0]!)).html).toContain("call Maple Court at +1 555 0100.");
    expect((await render(api, harbor)).html).toContain("call Harbor Lofts at +1 555 0199.");
  });

  test("a field the Account adds appears in every Workspace, and prints each one's value", async () => {
    const maple = await api.createWorkspace("Maple Court");
    const harbor = await sibling(maple, "Harbor Lofts");
    const field = (await expectStatus(
      maple.owner.post(`/v1/accounts/${maple.accountId}/detail-fields`, {
        label: "Office hours",
        type: "text",
      }),
      201,
    )) as DetailField;
    expect(field).toEqual({
      key: "officeHours",
      label: "Office hours",
      type: "text",
      custom: true,
    });

    const mine = await placeOf(maple);
    for (const place of [mine, harbor]) {
      const details = (await expectStatus(place.owner.get("/v1/details"), 200)) as WorkspaceDetails;
      expect(details.fields.map((f) => f.key)).toEqual([
        "name",
        "address",
        "phone",
        "email",
        "website",
        "officeHours",
      ]);
      expect(details.values.officeHours).toBe("");
    }
    await expectStatus(setDetails(mine, { officeHours: "9 to 5" }), 200);

    for (const place of [mine, harbor]) {
      await publishEmail(place, "<p>Open [{{ workspace.officeHours }}]</p>");
    }
    expect((await render(api, mine)).html).toContain("Open [9 to 5]");
    // Not filled in there: it prints nothing, and the publish passed its checks.
    expect((await render(api, harbor)).html).toContain("Open []");
  });

  test("the name is the Workspace's, and each detail is checked against its type", async () => {
    const workspace = await api.createWorkspace("Maple Court");
    const place = await placeOf(workspace);
    const before = (await expectStatus(place.owner.get("/v1/details"), 200)) as WorkspaceDetails;
    expect(before.values).toEqual({
      name: "Maple Court",
      address: "",
      phone: "",
      email: "",
      website: "",
    });

    const after = (await expectStatus(
      setDetails(place, {
        name: "Maple Court Homes",
        website: "maplecourt.example",
        email: " hi@maplecourt.example ",
      }),
      200,
    )) as WorkspaceDetails;
    expect(after.values).toMatchObject({
      name: "Maple Court Homes",
      website: "https://maplecourt.example",
      email: "hi@maplecourt.example",
    });
    const workspaces = (await expectStatus(workspace.owner.get("/v1/workspaces"), 200)) as {
      workspaces: { workspaceId: string; name: string }[];
    };
    expect(workspaces.workspaces.find((w) => w.workspaceId === place.workspaceId)?.name).toBe(
      "Maple Court Homes",
    );

    const refused = (await expectStatus(setDetails(place, { email: "not an address" }), 400)) as {
      error: { code: string; message: string };
    };
    expect(refused.error.code).toBe("invalid_detail");
    expect(refused.error.message).toMatch(/^Email /);
    await expectStatus(setDetails(place, { name: "" }), 400);
    await expectStatus(setDetails(place, { fax: "123" }), 400);
  });

  test("Managers change the details; only the Account's Owners and Admins add fields", async () => {
    const workspace = await api.createWorkspace("Maple Court");
    const editor = await workspace.addMember("editor");
    const manager = await workspace.addMember("manager");
    expect((await editor.get("/v1/details")).status).toBe(200);
    expect((await editor.patch("/v1/details", { values: { phone: "1" } })).status).toBe(403);
    expect((await workspace.patch("/v1/details", { values: { phone: "1" } })).status).toBe(403);
    expect((await manager.patch("/v1/details", { values: { phone: "1" } })).status).toBe(200);

    const fields = `/v1/accounts/${workspace.accountId}/detail-fields`;
    expect((await manager.post(fields, { label: "Office hours" })).status).toBe(404);
    // The list is theirs too: empty for a new Account, then the added fields, oldest first.
    expect((await manager.get(fields)).status).toBe(404);
    expect(await expectStatus(workspace.owner.get(fields), 200)).toEqual({ fields: [] });
    expect((await workspace.owner.post(fields, { label: "Office hours" })).status).toBe(201);
    expect((await manager.delete(`${fields}/officeHours`)).status).toBe(404);
    expect((await workspace.owner.delete(`${fields}/phone`)).status).toBe(404);
    // A second field of the same name gets its own key.
    const again = (await expectStatus(
      workspace.owner.post(fields, { label: "Office hours" }),
      201,
    )) as DetailField;
    expect(again.key).toBe("officeHours2");
    const listed = (await expectStatus(workspace.owner.get(fields), 200)) as {
      fields: DetailField[];
    };
    expect(listed.fields.map((f) => [f.key, f.label, f.custom])).toEqual([
      ["officeHours", "Office hours", true],
      ["officeHours2", "Office hours", true],
    ]);
  });

  test("a change to the details waits for a publish, and a Selected publish of the details takes it", async () => {
    const workspace = await api.createWorkspace("Maple Court");
    const place = await placeOf(workspace);
    await publishEmail(place, "<p>Call {{ workspace.phone }}.</p>");
    await expectStatus(setDetails(place, { phone: "+1 555 0100" }), 200);

    const drafts = (await expectStatus(place.owner.get("/v1/drafts"), 200)) as Drafts;
    expect(drafts.changes.added).toEqual(["details/phone"]);
    expect((await render(api, place)).html).toContain("Call .");

    await publish(place, { only: { details: true } });
    expect((await render(api, place)).html).toContain("Call +1 555 0100.");
  });

  test("the preview shows the details as they are now", async () => {
    const workspace = await api.createWorkspace("Maple Court");
    const place = await placeOf(workspace);
    await publishEmail(place, "<p>Call {{ workspace.phone }}.</p>");
    await expectStatus(setDetails(place, { phone: "+1 555 0100" }), 200);
    const preview = (await expectStatus(place.owner.post("/v1/preview", { template }), 200)) as {
      html: string;
    };
    expect(preview.html).toContain("Call +1 555 0100.");
  });

  test("a removed field prints nothing, and emails that show it still publish", async () => {
    const workspace = await api.createWorkspace("Maple Court");
    const place = await placeOf(workspace);
    const fields = `/v1/accounts/${workspace.accountId}/detail-fields`;
    await expectStatus(workspace.owner.post(fields, { label: "Gate code", type: "number" }), 201);
    await expectStatus(setDetails(place, { gateCode: "x" }), 400);
    await expectStatus(setDetails(place, { gateCode: "4512" }), 200);
    await publishEmail(place, "<p>Gate [{{ workspace.gateCode }}]</p>");
    expect((await render(api, place)).html).toContain("Gate [4512]");

    await expectStatus(workspace.owner.delete(`${fields}/gateCode`), 204);
    const details = (await expectStatus(place.owner.get("/v1/details"), 200)) as WorkspaceDetails;
    expect(details.fields.map((f) => f.key)).not.toContain("gateCode");
    const { checks } = await publish(place);
    expect(checks.filter((check) => check.check === "variables")).toEqual([]);
    expect((await render(api, place)).html).toContain("Gate []");
  });

  test("a payload's own top-level workspace wins over the details", async () => {
    const workspace = await api.createWorkspace("Maple Court");
    const place = await placeOf(workspace);
    await expectStatus(
      place.owner.put(`/v1/templates/${template}`, {
        schema: {
          type: "object",
          properties: { workspace: { type: "object", properties: { phone: { type: "string" } } } },
        },
        sample: { workspace: { phone: "from the app" } },
      }),
      200,
    );
    const slots = `/v1/templates/${template}/slots`;
    await expectStatus(place.owner.put(`${slots}/subject/en-US`, { value: "Hi" }), 200);
    await expectStatus(
      place.owner.put(`${slots}/body/en-US`, { value: "<p>{{ workspace.phone }}</p>" }),
      200,
    );
    await expectStatus(setDetails(place, { phone: "+1 555 0100" }), 200);
    await publish(place);
    const livery = createLivery({
      apiKey: place.sdkKey,
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      const email = await livery.render({ template, data: { workspace: { phone: "555 APP" } } });
      expect(email.html).toContain("555 APP");
    } finally {
      livery.close();
    }
  });
});
