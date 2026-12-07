import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";

/**
 * Plans (docs/adr/0054): an Account's plan names its monthly allowance of built-in sends, its
 * daily cap, how many Workspaces it may have, and how many emails and editors (docs/adr/0116).
 * An operator sets them with the plan script; there's no billing. Built-in sends count per
 * Account per UTC month; Provider and App sending, test keys and test sends don't.
 */

/**
 * The plan every Account starts on (docs/adr/0124): Livery is free and open source, so this is
 * the only plan anyone signs up to. `templates` counts per Workspace.
 */
export const FREE_PLAN = {
  name: "free",
  monthlyAllowance: 3000,
  dailyCap: 100,
  workspaces: 5,
  templates: 10,
  editors: null,
} as const;

/** Where to ask for more than the free plan allows. */
export const SUPPORT_EMAIL = "support@liverymail.com";

/** The share of the monthly allowance at which the Account's Owners hear they're close. */
export const ALLOWANCE_NOTICE_SHARE = 0.8;

/** What a plan allows. */
export const PlanSettings = z
  .object({
    /** Its name, lowercase: `free`, or another an operator defined. */
    name: z.string().openapi({ example: "free" }),
    /** Built-in sends a UTC calendar month, across the Account's Workspaces. */
    monthlyAllowance: z.number().int().positive().openapi({ example: 3000 }),
    /** Built-in sends a UTC day, across the Account's Workspaces. */
    dailyCap: z.number().int().positive().openapi({ example: 100 }),
    /** How many Workspaces the Account may have. */
    workspaces: z.number().int().positive().openapi({ example: 1 }),
    /**
     * How many emails each Workspace may have of its own, and the Account of common ones
     * (docs/adr/0124); a Workspace's copy of a common email doesn't count. Null: no limit.
     */
    templates: z.number().int().positive().nullable().default(null).openapi({ example: 5 }),
    /**
     * How many people may edit in the Account (docs/adr/0116): its Owners and Admins, its
     * Workspaces' Managers and Editors, and the invitations waiting to make someone one. Viewers
     * don't count. Null: no limit.
     */
    editors: z.number().int().positive().nullable().default(null).openapi({ example: 1 }),
  })
  .openapi("PlanSettings");

/**
 * `near_allowance`: this month's built-in sends reached 80% of the allowance;
 * `allowance_reached`: all of it, so built-in sends answer `quota_reached` until the month ends.
 */
export const PLAN_NOTICES = ["near_allowance", "allowance_reached"] as const;
export type PlanNotice = (typeof PLAN_NOTICES)[number];

export const AccountPlan = z
  .object({
    plan: PlanSettings,
    thisMonth: z.object({
      /** Built-in sends since the month began. */
      sent: z.number().int(),
      /** When the month began, UTC. */
      startedAt: z.iso.datetime(),
      /** When the count starts over: the next month's first day, UTC. */
      resetsAt: z.iso.datetime(),
    }),
    /** Built-in sends since midnight UTC. */
    today: z.object({ sent: z.number().int() }),
    /** How many Workspaces the Account has. */
    workspaces: z.number().int(),
    /** How many emails count against the plan's `templates`: common ones and Workspaces' own. */
    templates: z.number().int(),
    /** How many people count against the plan's `editors`, invitations waiting included. */
    editors: z.number().int(),
    notice: z.enum(PLAN_NOTICES).nullable(),
  })
  .openapi("AccountPlan");

export const getAccountPlan = createRoute({
  method: "get",
  path: "/v1/accounts/{accountId}/plan",
  summary:
    "The Account's plan and this month's built-in sends against its allowance (its Owners only)",
  request: { params: z.object({ accountId: z.string() }) },
  responses: {
    200: {
      description: "The plan and its usage.",
      content: { "application/json": { schema: AccountPlan } },
    },
    401: { description: "Not signed in.", content: { "application/json": { schema: ErrorBody } } },
    403: {
      description:
        "An Admin of the Account (the plan is its Owners'), or not signed in with a session.",
      content: { "application/json": { schema: ErrorBody } },
    },
    404: {
      description: "No such Account (for anyone but its Owners and Admins).",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export type PlanSettings = z.infer<typeof PlanSettings>;
/** A plan as the plan script defines it: no `templates` or `editors` is no limit on them. */
export type PlanDefinition = z.input<typeof PlanSettings>;
export type AccountPlan = z.infer<typeof AccountPlan>;
