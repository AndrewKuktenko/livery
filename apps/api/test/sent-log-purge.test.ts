import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { sentLogPurge } from "../src/sent-log-purge.ts";
import { createTestApi, type TestApi } from "./harness.ts";
import { json, publishBooking } from "./sending-fixtures.ts";

/**
 * The worker's daily Sent log purge (docs/adr/0052), at its entry point (docs/adr/0030): the
 * handler runs beside a Seam 1 API on its database, and the API shows what it left.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

describe("the Sent log purge", () => {
  let api: TestApi;
  let now = new Date();
  beforeAll(async () => {
    api = await createTestApi({ clock: () => now });
  });
  afterAll(() => api.close());

  test("clears recipients, subjects and HTML after 30 days, and keeps the rest", async () => {
    const workspace = await api.createWorkspace("Acme");
    await publishBooking(workspace);
    const live = workspace.withKey(await workspace.sdkKey());
    const testKey = workspace.withKey(await workspace.owner.createKey("send", "staging", "test"));
    const booking = { email: "booking.confirmed", data: { firstName: "Ada", reference: "B-1" } };

    now = new Date(Date.now() - 31 * DAY_MS);
    const old = await json(live.post("/v1/send", { ...booking, to: "old@example.com" }));
    const oldTest = await json(
      testKey.post("/v1/send", { ...booking, to: "old-test@example.com" }),
    );
    now = new Date(Date.now() - 29 * DAY_MS);
    const recent = await json(live.post("/v1/send", { ...booking, to: "recent@example.com" }));
    now = new Date();

    expect(await sentLogPurge(api.db)()).toEqual({ purged: 2 });

    expect((await json(workspace.owner.get(`/v1/sent/${old.body.sentId}`))).body).toMatchObject({
      to: null,
      subject: null,
      status: "sent",
      email: "booking.confirmed",
      version: 1,
      method: "builtin",
    });
    expect((await json(workspace.owner.get(`/v1/sent/${oldTest.body.sentId}`))).body).toMatchObject(
      { to: null, subject: null, html: null, hasHtml: false, test: true },
    );
    expect((await json(workspace.owner.get(`/v1/sent/${recent.body.sentId}`))).body).toMatchObject({
      to: "recent@example.com",
      subject: "Booking B-1 is confirmed",
    });
    // The log shows the last 30 days.
    const log = await json(workspace.owner.get("/v1/sent"));
    expect(log.body.emails.map((email: { to: string }) => email.to)).toEqual([
      "recent@example.com",
    ]);
    // Nothing more to clear.
    expect(await sentLogPurge(api.db)()).toEqual({ purged: 0 });
  });
});
