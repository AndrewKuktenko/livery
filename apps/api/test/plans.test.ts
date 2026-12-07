import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApi, testEmail, type TestApi, type WorkspaceSession } from "./harness.ts";
import { definePlan, json, publishBooking, setPlan } from "./sending-fixtures.ts";

/**
 * Plans (docs/adr/0054): an Account's plan names its monthly allowance of built-in sends, its
 * daily cap and how many Workspaces it may have. The operator's plan script sets them
 * (`runPlanScript`, tested at its entry point in plan-script.test.ts); here its `define` and
 * `assign` only put an Account on a plan small enough to reach.
 */

const booking = (to = "ada@example.com") => ({
  email: "booking.confirmed",
  to,
  data: { firstName: "Ada", reference: "B-1042" },
});

async function sendMany(send: ReturnType<WorkspaceSession["withKey"]>, times: number) {
  const statuses: number[] = [];
  for (let i = 0; i < times; i++) {
    statuses.push((await send.post("/v1/send", booking(`guest-${String(i)}@example.com`))).status);
  }
  return statuses;
}

const ok = (times: number) => Array.from({ length: times }, () => 200);

describe("the Free plan", () => {
  let api: TestApi;
  beforeAll(async () => {
    // As in production: signing up puts the Account on Free.
    api = await createTestApi({ accountPlan: "free" });
  });
  afterAll(() => api.close());

  test("is 3,000 emails a month, 100 a day, 5 Workspaces, 10 emails each and any number of editors, and a sixth Workspace is refused", async () => {
    const ada = await api.signUp(testEmail("ada"));
    const { accounts } = (await json(ada.get("/v1/accounts"))).body;
    const accountId = accounts[0].accountId as string;

    expect(await json(ada.get(`/v1/accounts/${accountId}/plan`))).toEqual({
      status: 200,
      body: {
        plan: {
          name: "free",
          monthlyAllowance: 3000,
          dailyCap: 100,
          workspaces: 5,
          templates: 10,
          editors: null,
        },
        thisMonth: { sent: 0, startedAt: expect.any(String), resetsAt: expect.any(String) },
        today: { sent: 0 },
        workspaces: 1,
        templates: 0,
        editors: 1,
        notice: null,
      },
    });

    for (const name of ["Second", "Third", "Fourth", "Fifth"]) {
      expect((await ada.post("/v1/workspaces", { name })).status).toBe(201);
    }
    const refused = await json(ada.post("/v1/workspaces", { name: "Sixth" }));
    expect(refused).toMatchObject({
      status: 409,
      body: { error: { code: "workspace_limit_reached" } },
    });
    expect(refused.body.error.message).toBe(
      "This account's plan includes 5 workspaces, and it has 5. Need more? Write to support@liverymail.com, or self-host Livery with no limits.",
    );

    // A plan with more Workspaces lets the next one in.
    await definePlan(api.db, { name: "six", monthlyAllowance: 3000, dailyCap: 100, workspaces: 6 });
    await setPlan(api.db, "six", [accountId]);
    expect((await ada.post("/v1/workspaces", { name: "Sixth" })).status).toBe(201);
    expect((await ada.post("/v1/workspaces", { name: "Seventh" })).status).toBe(409);
    expect((await json(ada.get(`/v1/accounts/${accountId}/plan`))).body.workspaces).toBe(6);
  });

  test("is read by the Account's Owners and Admins only", async () => {
    const ada = await api.signUp(testEmail("ada"));
    const { accounts } = (await json(ada.get("/v1/accounts"))).body;
    const stranger = await api.signUp(testEmail("stranger"));
    expect((await stranger.get(`/v1/accounts/${accounts[0].accountId}/plan`)).status).toBe(404);
  });
});

describe("the monthly allowance", () => {
  let api: TestApi;
  let now = new Date("2026-11-20T09:00:00Z");
  beforeAll(async () => {
    api = await createTestApi({ clock: () => now });
    await definePlan(api.db, { name: "small", monthlyAllowance: 10, dailyCap: 100, workspaces: 5 });
  });
  afterAll(() => api.close());

  test("at 80% the Owners get an email and a notice; at 100% sends are refused and logged, and nothing more counts", async () => {
    now = new Date("2026-11-20T09:00:00Z");
    const workspace = await api.createWorkspace("Acme");
    await setPlan(api.db, "small", [workspace.accountId]);
    await publishBooking(workspace);
    const send = workspace.withKey(await workspace.sdkKey());
    const plan = async () =>
      (await json(workspace.owner.get(`/v1/accounts/${workspace.accountId}/plan`))).body;
    const notices = () => api.outbox.filter((mail) => mail.subject.includes("of this month"));

    expect(await sendMany(send, 7)).toEqual(ok(7));
    expect(notices()).toEqual([]);
    expect(await plan()).toMatchObject({
      plan: { name: "small", monthlyAllowance: 10 },
      thisMonth: {
        sent: 7,
        startedAt: "2026-11-01T00:00:00.000Z",
        resetsAt: "2026-12-01T00:00:00.000Z",
      },
      today: { sent: 7 },
      notice: null,
    });

    // The 8th is 80%: one email to the Owner, and the notice.
    expect(await sendMany(send, 1)).toEqual([200]);
    // A notification (docs/adr/0065), which the Owner may turn off (notifications.test.ts).
    expect(notices()).toEqual([
      {
        to: workspace.owner.email,
        subject: "You've used 80% of this month's emails",
        text: expect.stringContaining("8 of the 10 emails"),
        html: expect.stringContaining("See your plan"),
      },
    ]);
    expect(notices()[0]!.text).toContain("December 1");
    expect((await plan()).notice).toBe("near_allowance");

    // Another Workspace of the Account shares the allowance; the email isn't sent twice.
    const made = await json(
      workspace.owner.post("/v1/workspaces", { name: "Acme two", accountId: workspace.accountId }),
    );
    const sibling = workspace.owner.in(made.body.workspaceId);
    await publishBooking({ ...sibling, owner: sibling } as unknown as WorkspaceSession);
    const siblingKey = await json(sibling.post("/v1/keys", { kind: "send", name: "sibling" }));
    const siblingSend = workspace.withKey(siblingKey.body.key as string);
    expect(await sendMany(siblingSend, 2)).toEqual(ok(2));
    expect(notices()).toHaveLength(1);

    // The 11th is refused: 429, logged as refused, and it isn't sent or counted.
    const before = api.builtinSends.length;
    const refused = await json(send.post("/v1/send", booking("one-too-many@example.com")));
    expect(refused).toMatchObject({
      status: 429,
      body: { error: { code: "quota_reached", sentId: expect.any(String) } },
    });
    expect(refused.body.error.message).toContain("10 emails");
    expect(api.builtinSends.length).toBe(before);
    expect(
      (await json(workspace.owner.get(`/v1/sent/${refused.body.error.sentId}`))).body,
    ).toMatchObject({ to: "one-too-many@example.com", status: "refused", code: "quota_reached" });
    expect((await siblingSend.post("/v1/send", booking())).status).toBe(429);
    expect(await plan()).toMatchObject({
      thisMonth: { sent: 10 },
      notice: "allowance_reached",
    });

    // The next UTC month starts over, notice and all.
    now = new Date("2026-12-01T00:00:01Z");
    expect(await plan()).toMatchObject({ thisMonth: { sent: 0 }, notice: null });
    expect(await sendMany(send, 8)).toEqual(ok(8));
    expect(notices()).toHaveLength(2);
  });

  test("provider sends and test keys don't count", async () => {
    now = new Date("2026-11-21T09:00:00Z");
    const workspace = await api.createWorkspace("Acme");
    await setPlan(api.db, "small", [workspace.accountId]);
    await publishBooking(workspace);
    const plan = async () =>
      (await json(workspace.owner.get(`/v1/accounts/${workspace.accountId}/plan`))).body;

    // A test key's emails go to the Test inbox.
    const testKey = workspace.withKey(await workspace.owner.createKey("send", "test", "test"));
    expect(await sendMany(testKey, 12)).toEqual(ok(12));

    // Emails through the Workspace's own provider are the customer's own.
    expect(
      (
        await workspace.owner.put("/v1/sending/connection", {
          provider: "resend",
          apiKey: "re_live_secret_1234",
        })
      ).status,
    ).toBe(200);
    expect((await workspace.owner.patch("/v1/sending", { method: "provider" })).status).toBe(200);
    const send = workspace.withKey(await workspace.sdkKey());
    expect(await sendMany(send, 12)).toEqual(ok(12));

    expect(await plan()).toMatchObject({ thisMonth: { sent: 0 }, today: { sent: 0 } });
  });

  test("the plan's daily cap counts every built-in send, from an own domain too", async () => {
    now = new Date("2026-11-22T09:00:00Z");
    await definePlan(api.db, {
      name: "trickle",
      monthlyAllowance: 100,
      dailyCap: 3,
      workspaces: 5,
    });
    const workspace = await api.createWorkspace("Acme");
    await setPlan(api.db, "trickle", [workspace.accountId]);
    await publishBooking(workspace);
    await workspace.owner.put("/v1/sending/domain", {
      fromAddress: "bookings@acme-trickle.example",
    });
    api.identities.verify("acme-trickle.example");
    await workspace.owner.post("/v1/sending/domain/check");
    const send = workspace.withKey(await workspace.sdkKey());

    expect(await sendMany(send, 3)).toEqual(ok(3));
    const refused = await json(send.post("/v1/send", booking()));
    expect(refused).toMatchObject({
      status: 429,
      body: { error: { code: "daily_cap_reached" } },
    });
    expect(refused.body.error.message).toContain("3 emails a day");

    now = new Date("2026-11-23T00:00:01Z");
    expect((await send.post("/v1/send", booking())).status).toBe(200);
  });
});
