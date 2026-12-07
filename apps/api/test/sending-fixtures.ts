import type { PlanDefinition } from "@livery/contract";
import { expect } from "vitest";
import type { Database } from "../src/db/client.ts";
import { runPlanScript } from "../src/plans.ts";
import type { WorkspaceSession } from "./harness.ts";

/**
 * Defines `plan` the way an operator does, with the plan script's `define` (its entry point,
 * docs/adr/0030), beside a Seam 1 API on its `db`.
 */
export async function definePlan(db: Database, plan: PlanDefinition): Promise<void> {
  await runPlanScript(db, [
    "define",
    plan.name,
    "--monthly",
    String(plan.monthlyAllowance),
    "--daily",
    String(plan.dailyCap),
    "--workspaces",
    String(plan.workspaces),
    ...(plan.templates == null ? [] : ["--templates", String(plan.templates)]),
    ...(plan.editors == null ? [] : ["--editors", String(plan.editors)]),
  ]);
}

/** Puts Accounts on plan `name` with the plan script's `assign`, as an operator does. */
export async function setPlan(db: Database, name: string, accountIds: string[]): Promise<void> {
  await runPlanScript(db, ["assign", name, ...accountIds]);
}

/**
 * A response's status and JSON body. The body is whatever the route answered: the tests check
 * it with `toMatchObject` and read the fields they need.
 */
export async function json(
  response: Promise<Response> | Response,
): Promise<{ status: number; body: any }> {
  const settled = await response;
  return { status: settled.status, body: await settled.json() };
}

/**
 * Publishes "booking.confirmed" ("Booking {{ reference }} is confirmed", "Hi {{ firstName }}")
 * from Acme Bookings, sent from bookings@acme.example with replies to help@acme.example; with
 * `sender` false, the Theme has a sender name but no address.
 */
export async function publishBooking(workspace: WorkspaceSession, sender = true): Promise<void> {
  const pushed = await workspace.put("/v1/templates/booking.confirmed", {
    schema: {
      type: "object",
      properties: { firstName: { type: "string" }, reference: { type: "string" } },
    },
    sample: { firstName: "Ada", reference: "B-1" },
  });
  const drafts = await Promise.all([
    workspace.put("/v1/templates/booking.confirmed/slots/subject/en-US", {
      value: "Booking {{ reference }} is confirmed",
    }),
    workspace.put("/v1/templates/booking.confirmed/slots/body/en-US", {
      value: "<p>Hi {{ firstName }}</p>",
    }),
    workspace.put("/v1/theme/senderName", { value: "Acme Bookings" }),
    ...(sender
      ? [
          workspace.put("/v1/theme/senderAddress", { value: "bookings@acme.example" }),
          workspace.put("/v1/theme/replyTo", { value: "help@acme.example" }),
        ]
      : []),
  ]);
  expect([pushed, ...drafts].map((r) => r.status)).toEqual(
    Array.from({ length: drafts.length + 1 }, () => 200),
  );
  expect((await workspace.owner.post("/v1/publish")).status).toBe(201);
}
