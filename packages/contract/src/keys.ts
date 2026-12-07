import { createRoute, z } from "@hono/zod-openapi";
import { KEY_KINDS, KEY_MODES, KEY_SCOPES } from "./api-key.ts";
import { ErrorBody } from "./errors.ts";

/**
 * API keys (docs/adr/0055). A send key renders and sends, and reads published bundles: safe in
 * an app's production config. A developer key (the CLI, the MCP server, scripts) belongs to the
 * person who made it and carries their current permissions. Each is live or test, and belongs to
 * a Workspace or, made by an Account's Owners and Admins, to the whole Account.
 */
const KeyKind = z.enum(KEY_KINDS).openapi({ example: "send" });
const KeyMode = z.enum(KEY_MODES).openapi({ example: "live" });
const KeyScope = z.enum(KEY_SCOPES).openapi({ example: "workspace" });

export const ApiKey = z
  .object({
    keyId: z.string(),
    kind: KeyKind,
    mode: KeyMode,
    scope: KeyScope,
    /** The Workspace a Workspace key works in; null for an Account key. */
    workspaceId: z.string().nullable(),
    name: z.string(),
    /** The key's first characters, to recognise it. */
    start: z.string(),
    /** Whose developer key it is (their member ID in the Workspace); null for send keys. */
    memberId: z.string().nullable(),
    /** The email of the person a developer key belongs to; null for send keys. */
    ownerEmail: z.string().nullable(),
    createdAt: z.string(),
    /** When Livery last accepted it; null if it was never used. */
    lastUsedAt: z.string().nullable(),
  })
  .openapi("ApiKey");

/** Returned once, when a key is created or rotated. Only a hash is stored. */
export const CreatedApiKey = ApiKey.extend({ key: z.string() }).openapi("CreatedApiKey");

export const ApiKeyInput = z
  .strictObject({
    kind: KeyKind,
    /** Live unless asked: a test key never delivers to a real inbox. */
    mode: KeyMode.default("live"),
    name: z.string().min(1).max(32),
  })
  .openapi("ApiKeyInput");

const errors = {
  400: { description: "Invalid input.", content: { "application/json": { schema: ErrorBody } } },
  401: { description: "Not signed in.", content: { "application/json": { schema: ErrorBody } } },
  403: {
    description: "Not allowed for this role or credential.",
    content: { "application/json": { schema: ErrorBody } },
  },
  404: { description: "No such key.", content: { "application/json": { schema: ErrorBody } } },
};

export const createApiKey = createRoute({
  method: "post",
  path: "/v1/keys",
  summary:
    "Create a key for this Workspace (a signed-in Manager); a developer key is theirs and acts as them",
  request: {
    body: { required: true, content: { "application/json": { schema: ApiKeyInput } } },
  },
  responses: {
    201: { description: "The key.", content: { "application/json": { schema: CreatedApiKey } } },
    ...errors,
  },
});

export const listApiKeys = createRoute({
  method: "get",
  path: "/v1/keys",
  summary: "This Workspace's keys: all of them for Managers, your own developer keys otherwise",
  responses: {
    200: {
      description: "Keys, oldest first.",
      content: { "application/json": { schema: z.object({ keys: z.array(ApiKey) }) } },
    },
    ...errors,
  },
});

const keyParam = z.object({ keyId: z.string() });

export const revokeApiKey = createRoute({
  method: "delete",
  path: "/v1/keys/{keyId}",
  summary: "Revoke a key now (Managers, or the person a developer key belongs to)",
  request: { params: keyParam },
  responses: { 204: { description: "Revoked." }, ...errors },
});

export const rotateApiKey = createRoute({
  method: "post",
  path: "/v1/keys/{keyId}/rotate",
  summary:
    "Replace a key with a new one of the same kind, mode and name; the old one stops working. A developer key only by its own person (403 not_your_key)",
  request: { params: keyParam },
  responses: {
    201: {
      description: "The new key.",
      content: { "application/json": { schema: CreatedApiKey } },
    },
    ...errors,
  },
});

const accountParam = z.object({ accountId: z.string() });
const accountKeyParam = accountParam.extend({ keyId: z.string() });
const accountErrors = {
  ...errors,
  404: {
    description: "No such Account (for anyone but its Owners and Admins), or no such key in it.",
    content: { "application/json": { schema: ErrorBody } },
  },
};

export const listAccountKeys = createRoute({
  method: "get",
  path: "/v1/accounts/{accountId}/keys",
  summary:
    "Every key in the Account: its Account keys, then each Workspace's keys (its Owners and Admins)",
  request: { params: accountParam },
  responses: {
    200: {
      description: "Account keys first, then Workspace keys, each oldest first.",
      content: { "application/json": { schema: z.object({ keys: z.array(ApiKey) }) } },
    },
    ...accountErrors,
  },
});

export const createAccountKey = createRoute({
  method: "post",
  path: "/v1/accounts/{accountId}/keys",
  summary:
    "Create an Account key, which works in every Workspace of the Account and names one per call (its Owners and Admins, signed in)",
  request: {
    params: accountParam,
    body: { required: true, content: { "application/json": { schema: ApiKeyInput } } },
  },
  responses: {
    201: { description: "The key.", content: { "application/json": { schema: CreatedApiKey } } },
    ...accountErrors,
  },
});

export const revokeAccountKey = createRoute({
  method: "delete",
  path: "/v1/accounts/{accountId}/keys/{keyId}",
  summary:
    "Revoke any key in the Account now, an Account key or a Workspace's (its Owners and Admins)",
  request: { params: accountKeyParam },
  responses: { 204: { description: "Revoked." }, ...accountErrors },
});

export const rotateAccountKey = createRoute({
  method: "post",
  path: "/v1/accounts/{accountId}/keys/{keyId}/rotate",
  summary:
    "Replace any key in the Account with a new one of the same kind, mode, scope and name (its Owners and Admins; a developer key only by its own person, 403 not_your_key)",
  request: { params: accountKeyParam },
  responses: {
    201: {
      description: "The new key.",
      content: { "application/json": { schema: CreatedApiKey } },
    },
    ...accountErrors,
  },
});

export type ApiKey = z.infer<typeof ApiKey>;
export type CreatedApiKey = z.infer<typeof CreatedApiKey>;
export type ApiKeyInput = z.input<typeof ApiKeyInput>;
