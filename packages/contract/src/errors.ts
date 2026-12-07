import { z } from "@hono/zod-openapi";

/** Every 4xx/5xx JSON body has this shape, so CLI and agents can parse failures. */
export const ErrorBody = z
  .object({
    error: z.object({
      code: z.string(),
      message: z.string(),
    }),
  })
  .openapi("Error");

/**
 * A publish or rollback refused because a developer key (an agent) asked: `agent_publish_off` while
 * the Workspace doesn't let agents publish, or `critical_template` when it would change a
 * critical Template's email (`templates`). Request a publish instead (`POST /v1/publish-requests`).
 */
export const AgentPublishRefused = z
  .object({
    error: z.object({
      code: z.enum(["agent_publish_off", "critical_template"]),
      message: z.string(),
      templates: z.array(z.string()).optional(),
    }),
  })
  .openapi("AgentPublishRefused");

export type ErrorBody = z.infer<typeof ErrorBody>;
export type AgentPublishRefused = z.infer<typeof AgentPublishRefused>;
