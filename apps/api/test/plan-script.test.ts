import { afterAll, beforeAll, expect, test } from "vitest";
import { runPlanScript } from "../src/plans.ts";
import { createTestApi, testEmail, type TestApi } from "./harness.ts";
import { json } from "./sending-fixtures.ts";

/**
 * The operator script `set-plan` (docs/adr/0054), at its entry point (docs/adr/0030): it runs
 * beside a Seam 1 API on its database, with the arguments the operator types, and the API shows
 * the Account on its new plan.
 */

let api: TestApi;
beforeAll(async () => {
  api = await createTestApi({ accountPlan: "free" });
});
afterAll(() => api.close());

async function newAccount() {
  const person = await api.signUp(testEmail("owner"));
  const { accounts } = (await json(person.get("/v1/accounts"))).body;
  return { person, accountId: accounts[0].accountId as string };
}

test("defines a plan, then puts Accounts on it", async () => {
  const ada = await newAccount();
  const grace = await newAccount();

  expect(
    await runPlanScript(api.db, [
      "define",
      "team",
      "--monthly",
      "50000",
      "--daily",
      "2000",
      "--workspaces",
      "10",
      "--templates",
      "200",
      "--editors",
      "5",
    ]),
  ).toEqual({
    defined: {
      name: "team",
      monthlyAllowance: 50000,
      dailyCap: 2000,
      workspaces: 10,
      templates: 200,
      editors: 5,
    },
  });
  expect(await runPlanScript(api.db, ["assign", "team", ada.accountId, grace.accountId])).toEqual({
    assigned: 2,
  });

  for (const { person, accountId } of [ada, grace]) {
    expect((await json(person.get(`/v1/accounts/${accountId}/plan`))).body.plan).toEqual({
      name: "team",
      monthlyAllowance: 50000,
      dailyCap: 2000,
      workspaces: 10,
      templates: 200,
      editors: 5,
    });
    expect((await person.post("/v1/workspaces", { name: "Second" })).status).toBe(201);
  }

  // Defining it again changes it for every Account on it; a limit left out is no limit.
  await runPlanScript(api.db, [
    "define",
    "team",
    "--monthly",
    "60000",
    "--daily",
    "2000",
    "--workspaces",
    "10",
  ]);
  expect(
    (await json(ada.person.get(`/v1/accounts/${ada.accountId}/plan`))).body.plan,
  ).toMatchObject({ monthlyAllowance: 60000, templates: null, editors: null });

  // And back to Free, which the migrations define.
  expect(await runPlanScript(api.db, ["assign", "free", ada.accountId])).toEqual({ assigned: 1 });
  expect((await json(ada.person.get(`/v1/accounts/${ada.accountId}/plan`))).body.plan.name).toBe(
    "free",
  );
});

test("refuses what it can't do, and changes nothing", async () => {
  const ada = await newAccount();
  await expect(runPlanScript(api.db, ["assign", "nonesuch", ada.accountId])).rejects.toThrow(
    'No plan "nonesuch"',
  );
  await expect(runPlanScript(api.db, ["assign", "free", "not-an-id"])).rejects.toThrow(
    "Not an Account ID: not-an-id",
  );
  await expect(
    runPlanScript(api.db, [
      "define",
      "Big Plan",
      "--monthly",
      "1",
      "--daily",
      "1",
      "--workspaces",
      "1",
    ]),
  ).rejects.toThrow("lowercase");
  await expect(
    runPlanScript(api.db, [
      "define",
      "big",
      "--monthly",
      "lots",
      "--daily",
      "1",
      "--workspaces",
      "1",
    ]),
  ).rejects.toThrow("--monthly");
  await expect(runPlanScript(api.db, ["define", "big", "--monthly", "1"])).rejects.toThrow(
    "--daily",
  );
  for (const flag of ["--templates", "--editors"]) {
    await expect(
      runPlanScript(api.db, [
        "define",
        "big",
        "--monthly",
        "1",
        "--daily",
        "1",
        "--workspaces",
        "1",
        flag,
        "0",
      ]),
    ).rejects.toThrow(flag);
  }
  await expect(runPlanScript(api.db, ["upgrade"])).rejects.toThrow("Usage");
  expect((await json(ada.person.get(`/v1/accounts/${ada.accountId}/plan`))).body.plan.name).toBe(
    "free",
  );
});
