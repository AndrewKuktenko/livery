import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApi, type TestApi } from "./harness.ts";
import { json, publishBooking } from "./sending-fixtures.ts";

/**
 * `GET /v1/sending/from`: what the editor can't work out by itself about who a Workspace's emails
 * come from. Built-in sending sends from Livery's address for the Workspace (or its verified
 * domain's), under the Brand's sender name or else the Workspace's; a provider and an app send
 * from the Brand's sender address. Every member previews emails, so every member may ask.
 */
describe("GET /v1/sending/from", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("built-in sending: Livery's address for the Workspace, and its name when the Theme has none", async () => {
    const workspace = await api.createWorkspace("Corner Cafe");
    const editor = await workspace.addMember("editor");
    const viewer = await workspace.addMember("viewer");

    const seen = await json(editor.get("/v1/sending/from"));

    expect(seen).toEqual({
      status: 200,
      body: {
        method: "builtin",
        builtinSending: "on",
        address: expect.stringMatching(/^corner-cafe[a-z0-9-]*@mail\.livery\.test$/),
        ownDomain: false,
        defaultName: "Corner Cafe",
      },
    });
    expect((await json(viewer.get("/v1/sending/from"))).body).toEqual(seen.body);
  });

  test("it's the address built-in sending really sends from, with the Theme's sender name even without a sender address", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace, false);
    const { address } = (await json(workspace.owner.get("/v1/sending/from"))).body;

    const sent = await workspace
      .withKey(await workspace.sdkKey())
      .post("/v1/send", { email: "booking.confirmed", to: "ada@example.com", data: {} });

    expect(sent.status).toBe(200);
    expect(api.builtinSends.at(-1)?.from).toBe(`"Acme Bookings" <${address}>`);
  });

  test("once the Workspace's own domain is verified, its chosen address", async () => {
    const workspace = await api.createWorkspace("Verified Cafe");
    await workspace.owner.put("/v1/sending/domain", { fromAddress: "hello@verified-cafe.example" });
    api.identities.verify("verified-cafe.example");
    await workspace.owner.post("/v1/sending/domain/check");

    expect((await json(workspace.owner.get("/v1/sending/from"))).body).toMatchObject({
      method: "builtin",
      address: "hello@verified-cafe.example",
      ownDomain: true,
    });
  });

  test("through a provider or the app: the Theme's sender address, so none of Livery's", async () => {
    const workspace = await api.createWorkspace("Own Provider");
    for (const method of ["provider", "app"] as const) {
      expect((await workspace.owner.patch("/v1/sending", { method })).status).toBe(200);

      expect((await json(workspace.owner.get("/v1/sending/from"))).body).toEqual({
        method,
        builtinSending: "on",
        address: null,
        ownDomain: false,
        defaultName: null,
      });
    }
  });

  test("says when built-in sending isn't switched on here", async () => {
    const off = await createTestApi({ builtinSendingOff: true });
    try {
      const workspace = await off.createWorkspace("Quiet");
      expect((await json(workspace.owner.get("/v1/sending/from"))).body).toMatchObject({
        method: "builtin",
        builtinSending: "off",
      });
    } finally {
      await off.close();
    }
  });
});
