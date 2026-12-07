import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { sendingDomainCheck } from "../src/sending-domain-check.ts";
import { createTestApi, type TestApi } from "./harness.ts";
import { json, publishBooking } from "./sending-fixtures.ts";

/**
 * The worker's domain check (docs/adr/0059), at its entry point (docs/adr/0030): the handler runs
 * beside a Seam 1 API on its database with the same in-memory SES, and the API shows what it
 * found. No one has the editor open: the worker alone verifies the domain.
 */

describe("the domain check", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("verifies the domains SES has found, marks the ones it gave up on, and leaves the rest", async () => {
    const acme = await api.createWorkspace("Acme");
    const globex = await api.createWorkspace("Globex");
    const initech = await api.createWorkspace("Initech");
    await publishBooking(acme);
    for (const [workspace, fromAddress] of [
      [acme, "bookings@acme-check.example"],
      [globex, "hello@globex-check.example"],
      [initech, "hi@initech-check.example"],
    ] as const) {
      expect((await workspace.owner.put("/v1/sending/domain", { fromAddress })).status).toBe(200);
    }
    const check = sendingDomainCheck(api.db, api.identities);

    expect(await check()).toEqual({ checked: 3, verified: 0, failed: 0 });

    api.identities.verify("acme-check.example");
    api.identities.fail("globex-check.example");
    expect(await check()).toEqual({ checked: 3, verified: 1, failed: 1 });

    expect((await json(acme.owner.get("/v1/sending/domain"))).body).toMatchObject({
      sendsFrom: "bookings@acme-check.example",
      domain: { status: "verified", checkedAt: expect.any(String) },
    });
    expect((await json(globex.owner.get("/v1/sending/domain"))).body.domain.status).toBe("failed");
    expect((await json(initech.owner.get("/v1/sending/domain"))).body.domain.status).toBe(
      "pending",
    );
    // From now on Acme's emails come from its own address.
    const send = acme.withKey(await acme.sdkKey());
    expect(
      (
        await send.post("/v1/send", {
          email: "booking.confirmed",
          to: "ada@example.com",
          data: { firstName: "Ada", reference: "B-1" },
        })
      ).status,
    ).toBe(200);
    expect(api.builtinSends.at(-1)?.from).toBe('"Acme Bookings" <bookings@acme-check.example>');

    // Only the one still waiting is checked again.
    expect(await check()).toEqual({ checked: 1, verified: 0, failed: 0 });
  });

  test("verifies an Account's domain too (docs/adr/0078)", async () => {
    const riverside = await api.createWorkspace("Riverside");
    const base = `/v1/accounts/${riverside.accountId}/sending/domain`;
    const added = await riverside.owner.put(base, { fromAddress: "hello@riverside-check.example" });
    expect(added.status).toBe(200);
    const check = sendingDomainCheck(api.db, api.identities);
    api.identities.verify("riverside-check.example");

    expect(await check()).toMatchObject({ verified: 1 });
    expect((await json(riverside.owner.get(base))).body.domain.status).toBe("verified");
    expect((await json(riverside.owner.get("/v1/sending/domain"))).body.sendsFrom).toBe(
      "hello@riverside-check.example",
    );
  });

  test("does nothing where own domains are off", async () => {
    expect(await sendingDomainCheck(api.db, undefined)()).toEqual({
      checked: 0,
      verified: 0,
      failed: 0,
    });
  });
});
