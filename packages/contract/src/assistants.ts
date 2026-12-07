import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";
import { WorkspaceMembership } from "./members.ts";

/**
 * Connected assistants: hosted AI apps (MCP clients such as Claude or ChatGPT) that a Member
 * authorizes through Livery's OAuth server for one of their Workspaces. An assistant acts as an
 * agent (docs/adr/0022): it drafts and asks for publishes, and never publishes a critical
 * Template. See docs/adr/0033.
 */

/** The OAuth scope an assistant asks for: act as an agent of the Member in one Workspace. */
export const ASSISTANT_SCOPE = "agent";

/** What the consent screen shows about an assistant asking to connect. */
export const AssistantConsentRequest = z
  .object({
    /** The name the assistant registered with; it chose it, so the screen says so. */
    assistantName: z.string(),
    /** Where approving or denying returns the browser to. */
    redirectHost: z.string(),
    /** The Workspaces the person can connect it to, with their Role in each. */
    workspaces: z.array(WorkspaceMembership),
  })
  .openapi("AssistantConsentRequest");
export type AssistantConsentRequest = z.infer<typeof AssistantConsentRequest>;

export const ASSISTANT_DECISIONS = ["approve", "deny"] as const;

export const AssistantConsentDecision = z
  .object({
    /** The consent page's query string, as the authorization server signed it. */
    oauthQuery: z.string().min(1),
    decision: z.enum(ASSISTANT_DECISIONS),
    /** The Workspace to connect it to. Required to approve. */
    workspaceId: z.string().optional(),
  })
  .openapi("AssistantConsentDecision");

export const ConnectedAssistant = z
  .object({
    /** The grant: one assistant, in one Workspace, for this person. */
    grantId: z.string(),
    name: z.string(),
    workspaceId: z.string(),
    /** Empty when the person is no longer a Member of it (its tokens no longer work). */
    workspaceName: z.string(),
    connectedAt: z.string(),
    /** The last request it made with its token; null when it hasn't made one. */
    lastUsedAt: z.string().nullable(),
  })
  .openapi("ConnectedAssistant");
export type ConnectedAssistant = z.infer<typeof ConnectedAssistant>;

const errors = {
  400: { description: "Invalid input.", content: { "application/json": { schema: ErrorBody } } },
  401: { description: "Not signed in.", content: { "application/json": { schema: ErrorBody } } },
  403: {
    description: "Not allowed for this credential or Workspace.",
    content: { "application/json": { schema: ErrorBody } },
  },
  404: {
    description: "No such assistant or grant.",
    content: { "application/json": { schema: ErrorBody } },
  },
};

export const getAssistantConsent = createRoute({
  method: "get",
  path: "/v1/assistant-consent",
  summary:
    "What an assistant asking to connect is, for the consent screen (signed in; no Workspace header)",
  request: { query: z.object({ oauthQuery: z.string().min(1) }) },
  responses: {
    200: {
      description: "The assistant and the Workspaces it could connect to.",
      content: { "application/json": { schema: AssistantConsentRequest } },
    },
    ...errors,
  },
});

export const decideAssistantConsent = createRoute({
  method: "post",
  path: "/v1/assistant-consent",
  summary: "Approve an assistant for one of your Workspaces, or deny it (signed in)",
  request: {
    body: { required: true, content: { "application/json": { schema: AssistantConsentDecision } } },
  },
  responses: {
    200: {
      description: "Where to send the browser: back to the assistant, with a code or an error.",
      content: { "application/json": { schema: z.object({ redirectUrl: z.string() }) } },
    },
    ...errors,
  },
});

export const listConnectedAssistants = createRoute({
  method: "get",
  path: "/v1/connected-assistants",
  summary: "The assistants you connected, in every Workspace (signed in)",
  responses: {
    200: {
      description: "Your grants, newest first.",
      content: {
        "application/json": { schema: z.object({ assistants: z.array(ConnectedAssistant) }) },
      },
    },
    ...errors,
  },
});

export const revokeConnectedAssistant = createRoute({
  method: "delete",
  path: "/v1/connected-assistants/{grantId}",
  summary: "Disconnect an assistant: its access and refresh tokens stop working at once",
  request: { params: z.object({ grantId: z.string() }) },
  responses: { 204: { description: "Revoked." }, ...errors },
});
