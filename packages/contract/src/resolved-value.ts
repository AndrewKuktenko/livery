import { z } from "@hono/zod-openapi";

/**
 * Where a resolved value comes from: `default` is Livery's built-in value (the Workspace set
 * none), `workspace` the Workspace's own draft.
 */
export const VALUE_SOURCES = ["default", "workspace"] as const;
export const ValueSource = z.enum(VALUE_SOURCES).openapi({ example: "workspace" });

/** A Theme field's or Slot's value in effect, drafts included, and where it comes from. */
export const ResolvedValue = z
  .object({ value: z.string(), source: ValueSource })
  .openapi("ResolvedValue");

export type ValueSource = z.infer<typeof ValueSource>;
export type ResolvedValue = z.infer<typeof ResolvedValue>;
