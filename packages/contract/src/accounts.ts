import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";
import { AccountRole, Invitation, Role } from "./members.ts";

/**
 * Accounts own Workspaces (docs/adr/0048). These routes take a signed-in person and no
 * Workspace header: the Account is in the path, and its Owners and Admins call them.
 */

const errors = {
  400: { description: "Invalid input.", content: { "application/json": { schema: ErrorBody } } },
  401: { description: "Not signed in.", content: { "application/json": { schema: ErrorBody } } },
  403: {
    description: "Not an Owner or Admin of this Account, or not signed in with a session.",
    content: { "application/json": { schema: ErrorBody } },
  },
  404: {
    description: "No such Account or person.",
    content: { "application/json": { schema: ErrorBody } },
  },
};

/** An Account the signed-in person owns or administers. */
export const AccountMembership = z
  .object({ accountId: z.string(), name: z.string(), role: AccountRole })
  .openapi("AccountMembership");

export const listAccounts = createRoute({
  method: "get",
  path: "/v1/accounts",
  summary:
    "The Accounts the signed-in person is an Owner or Admin of, by name (empty for someone who only works in Workspaces they were invited to)",
  responses: {
    200: {
      description: "Accounts sorted by name.",
      content: {
        "application/json": { schema: z.object({ accounts: z.array(AccountMembership) }) },
      },
    },
    ...errors,
  },
});

const accountParam = z.object({ accountId: z.string() });

/** One of the Account's Workspaces, as its Workspaces list shows it. */
export const AccountWorkspace = z
  .object({
    workspaceId: z.string(),
    name: z.string(),
    /** Its short name in the API: an Account key names a Workspace by its ID or this. */
    slug: z.string(),
    createdAt: z.string(),
    /** How many Members it has (the Account's Owners and Admins not counted). */
    members: z.number().int(),
    /** How many invitations to it wait to be accepted (and haven't expired). */
    invited: z.number().int(),
  })
  .openapi("AccountWorkspace");

export const listAccountWorkspaces = createRoute({
  method: "get",
  path: "/v1/accounts/{accountId}/workspaces",
  summary: "Every Workspace of the Account, by name (its Owners and Admins)",
  request: { params: accountParam },
  responses: {
    200: {
      description: "Workspaces sorted by name.",
      content: {
        "application/json": { schema: z.object({ workspaces: z.array(AccountWorkspace) }) },
      },
    },
    ...errors,
  },
});

/**
 * Someone with a place in the Account: an Owner or Admin (`accountRole`), a Member of any of its
 * Workspaces (`workspaces`, with their Role in each), or both.
 */
export const AccountPerson = z
  .object({
    userId: z.string(),
    email: z.string(),
    /** Their name, when they gave one. */
    name: z.string().optional(),
    accountRole: AccountRole.nullable(),
    workspaces: z.array(z.object({ workspaceId: z.string(), memberId: z.string(), role: Role })),
  })
  .openapi("AccountPerson");

export const listAccountPeople = createRoute({
  method: "get",
  path: "/v1/accounts/{accountId}/people",
  summary:
    "Everyone in the Account: its Owners and Admins, and the Members of each of its Workspaces with their Role there (its Owners and Admins)",
  request: { params: accountParam },
  responses: {
    200: {
      description: "Owners first, then Admins, then everyone else, each by email.",
      content: { "application/json": { schema: z.object({ people: z.array(AccountPerson) }) } },
    },
    ...errors,
  },
});

export const setAccountRole = createRoute({
  method: "patch",
  path: "/v1/accounts/{accountId}/people/{userId}",
  summary:
    "Make someone already in the Account an Admin or Owner, or take their Account role away (`null`). Owners and Admins, signed in; only Owners grant or take away Owner, and the last Owner stays",
  request: {
    params: accountParam.extend({ userId: z.string() }),
    body: {
      required: true,
      content: {
        "application/json": { schema: z.strictObject({ accountRole: AccountRole.nullable() }) },
      },
    },
  },
  responses: {
    200: {
      description: "The person, with their new Account role.",
      content: { "application/json": { schema: AccountPerson } },
    },
    409: {
      description:
        "`last_owner`: that would leave the Account with no Owner. `editor_limit_reached`: they don't edit yet, and the Account has as many people who edit as its plan allows (docs/adr/0116).",
      content: { "application/json": { schema: ErrorBody } },
    },
    ...errors,
  },
});

export const removeAccountPerson = createRoute({
  method: "delete",
  path: "/v1/accounts/{accountId}/people/{userId}",
  summary:
    "Remove someone from the Account: their Account role and their membership of every Workspace in it. Owners and Admins, signed in; only Owners remove an Owner, the last Owner stays, and no one removes themselves. Their sign-in stays",
  request: { params: accountParam.extend({ userId: z.string() }) },
  responses: {
    204: { description: "Removed." },
    409: {
      description:
        "That would leave the Account with no Owner (`last_owner`), or it's you (`yourself`).",
      content: { "application/json": { schema: ErrorBody } },
    },
    ...errors,
  },
});

/** An invitation to one of the Account's Workspaces that no one has accepted yet. */
export const AccountInvitation = Invitation.extend({
  workspaceId: z.string(),
  /** Who sent it: their name and email, or the email alone. */
  inviter: z.string(),
}).openapi("AccountInvitation");

export const listAccountInvitations = createRoute({
  method: "get",
  path: "/v1/accounts/{accountId}/invitations",
  summary:
    "Every invitation to the Account's Workspaces still waiting to be accepted, oldest first (its Owners and Admins). Cancel one with DELETE /v1/invitations/{invitationId} in its Workspace",
  request: { params: accountParam },
  responses: {
    200: {
      description: "Pending, unexpired invitations, oldest first.",
      content: {
        "application/json": { schema: z.object({ invitations: z.array(AccountInvitation) }) },
      },
    },
    ...errors,
  },
});

export const deleteAccount = createRoute({
  method: "delete",
  path: "/v1/accounts/{accountId}",
  summary:
    "Delete the Account, with every Workspace in it and everything they hold (its Owners, signed in; docs/adr/0075). `name` must be the Account's name, as a typed confirmation. Its people keep their sign-ins",
  request: {
    params: accountParam,
    body: {
      required: true,
      content: { "application/json": { schema: z.strictObject({ name: z.string() }) } },
    },
  },
  responses: {
    204: { description: "Deleted." },
    ...errors,
  },
});

export const renameAccount = createRoute({
  method: "patch",
  path: "/v1/accounts/{accountId}",
  summary: "Rename the Account (its Owners, signed in)",
  request: {
    params: accountParam,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({ name: z.string().trim().min(1).max(100) }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Renamed.",
      content: { "application/json": { schema: AccountMembership } },
    },
    ...errors,
  },
});

export type AccountInvitation = z.infer<typeof AccountInvitation>;
export type AccountMembership = z.infer<typeof AccountMembership>;
export type AccountWorkspace = z.infer<typeof AccountWorkspace>;
export type AccountPerson = z.infer<typeof AccountPerson>;
