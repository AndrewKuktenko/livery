import { afterAll, beforeAll, expect, test } from "vitest";
import { resumeSending } from "../src/builtin-sending.ts";
import { createTestApi, type TestApi } from "./harness.ts";
import { json, publishBooking } from "./sending-fixtures.ts";
import { sesNotification, signedSnsBody } from "./sns-fixtures.ts";

/**
 * The operator script `resume-sending` (docs/adr/0059), at its entry point (docs/adr/0030): it
 * runs beside a Seam 1 API on its database, and the API shows the Account sending again.
 */

let api: TestApi;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

test("resumes a paused Account, and its rates start over", async () => {
  const workspace = await api.createWorkspace("Acme");
  await publishBooking(workspace);
  const send = workspace.withKey(await workspace.sdkKey());
  const booking = {
    email: "booking.confirmed",
    to: "ada@example.com",
    data: { firstName: "Ada", reference: "B-1" },
  };
  for (let i = 0; i < 20; i++) expect((await send.post("/v1/send", booking)).status).toBe(200);
  await api.postSns(
    signedSnsBody(sesNotification({ type: "Complaint", workspaceId: workspace.workspaceId })),
  );
  expect((await send.post("/v1/send", booking)).status).toBe(409);

  expect(await resumeSending(api.db, [workspace.accountId])).toEqual({ resumed: 1 });

  expect((await json(workspace.owner.get("/v1/sending/domain"))).body.paused).toBeNull();
  expect((await send.post("/v1/send", booking)).status).toBe(200);
  // The complaint that paused it no longer counts: one bounce in 21 isn't above 5%.
  await api.postSns(
    signedSnsBody(sesNotification({ type: "Bounce", workspaceId: workspace.workspaceId })),
  );
  expect((await json(workspace.owner.get("/v1/sending/domain"))).body.paused).toBeNull();
  // An Account that isn't paused is left as it is.
  expect(await resumeSending(api.db, [workspace.accountId])).toEqual({ resumed: 0 });
});
