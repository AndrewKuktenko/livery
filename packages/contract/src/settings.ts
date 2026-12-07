import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";

/** The settings a Manager changes. */
const ChangeableSettings = z.object({
  /**
   * Developer keys (agents) may publish, and their publish requests publish at once, as long as no
   * critical Template's email changes. Off by default: a Manager approves each one.
   */
  agentsMayPublish: z.boolean(),
});

/** Settings that apply to the whole Workspace. */
export const WorkspaceSettings = ChangeableSettings.openapi("WorkspaceSettings");

export const getWorkspaceSettings = createRoute({
  method: "get",
  path: "/v1/settings",
  summary: "The Workspace's settings",
  responses: {
    200: {
      description: "The settings.",
      content: { "application/json": { schema: WorkspaceSettings } },
    },
  },
});

export const updateWorkspaceSettings = createRoute({
  method: "patch",
  path: "/v1/settings",
  summary: "Change the Workspace's settings (Managers, signed in; API keys can't)",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: ChangeableSettings.partial().strict() } },
    },
  },
  responses: {
    200: {
      description: "The settings after the change.",
      content: { "application/json": { schema: WorkspaceSettings } },
    },
    403: {
      description: "Not a Manager, or an API key.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export type WorkspaceSettings = z.infer<typeof WorkspaceSettings>;
