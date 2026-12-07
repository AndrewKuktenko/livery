import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";

/**
 * "Getting started" on Emails, for the signed-in person in this Workspace (spec #50: "a
 * dismissible checklist on Emails"): whether they dismissed it, on any device, and what they've
 * done themselves that it ticks.
 */
export const GettingStarted = z
  .object({
    /** They dismissed it: it doesn't come back, in any browser. */
    dismissed: z.boolean(),
    /** They created or changed an email here themselves (not someone before they joined). */
    editedAnEmail: z.boolean(),
  })
  .openapi("GettingStarted");
export type GettingStarted = z.infer<typeof GettingStarted>;

const errors = {
  401: { description: "Not signed in.", content: { "application/json": { schema: ErrorBody } } },
  403: {
    description: "Only a signed-in person, never a key, has a checklist.",
    content: { "application/json": { schema: ErrorBody } },
  },
};

export const getGettingStarted = createRoute({
  method: "get",
  path: "/v1/getting-started",
  summary: "Your Getting started checklist in this Workspace (signed in)",
  responses: {
    200: {
      description: "Whether you dismissed it, and what you've done.",
      content: { "application/json": { schema: GettingStarted } },
    },
    ...errors,
  },
});

export const dismissGettingStarted = createRoute({
  method: "put",
  path: "/v1/getting-started/dismissed",
  summary: "Dismiss your Getting started checklist in this Workspace, on every device",
  responses: {
    200: {
      description: "Dismissed.",
      content: { "application/json": { schema: GettingStarted } },
    },
    ...errors,
  },
});
