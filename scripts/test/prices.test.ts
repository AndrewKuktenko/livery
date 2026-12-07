import { expect, test } from "vitest";
import { FREE } from "../../apps/site/src/facts.ts";
import { FREE_PLAN } from "../../packages/contract/src/index.ts";

/**
 * The limits the site states for the free hosted service (`FREE`) are the ones the product
 * enforces (`FREE_PLAN`). The site doesn't depend on the contract, so this holds the two together.
 */
test("the site states the free plan's limits the product enforces", () => {
  expect({
    workspaces: FREE.workspaces,
    emailsPerWorkspace: FREE.emailsPerWorkspace,
    editors: FREE.editors,
    sendsPerMonth: FREE.sendsPerMonth,
    sendsPerDay: FREE.sendsPerDay,
  }).toEqual({
    workspaces: FREE_PLAN.workspaces,
    emailsPerWorkspace: FREE_PLAN.templates,
    editors: FREE_PLAN.editors,
    sendsPerMonth: FREE_PLAN.monthlyAllowance,
    sendsPerDay: FREE_PLAN.dailyCap,
  });
});
