import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";
import { isUuid } from "./uuid.ts";

/**
 * Signed-in requests name their Workspace with this header; API keys already belong to one.
 * (A custom header also means browsers can't send these requests cross-site without CORS.)
 */
export const WORKSPACE_HEADER = "livery-workspace";

/**
 * A Member's Role in one Workspace (GLOSSARY Role). Viewers read and send themselves tests;
 * Editors also draft, and ask a Manager to publish; Managers also publish, roll back, invite,
 * and manage Workspace keys and settings. An Account's Owners and Admins act as Managers
 * in every Workspace of it (docs/adr/0048).
 */
export const ROLES = ["manager", "editor", "viewer"] as const;
export const Role = z.enum(ROLES).openapi({ example: "editor" });

/**
 * A person's role in an Account: Owners and Admins see and manage every Workspace of it, and
 * create Workspaces. Only Owners make Owners (docs/adr/0048).
 */
export const ACCOUNT_ROLES = ["owner", "admin"] as const;
export const AccountRole = z.enum(ACCOUNT_ROLES).openapi({ example: "admin" });

export const Member = z
  .object({
    memberId: z.string(),
    email: z.string(),
    /** The name they gave when they joined, if they gave one: the editor shows it over the email. */
    name: z.string().optional(),
    role: Role,
    /**
     * Set for the Account's Owners and Admins, who act as Managers here with no membership of
     * their own: their role here follows their Account role, not this Workspace's members.
     */
    accountRole: AccountRole.nullable(),
  })
  .openapi("Member");

const errors = {
  400: { description: "Invalid input.", content: { "application/json": { schema: ErrorBody } } },
  401: { description: "Not signed in.", content: { "application/json": { schema: ErrorBody } } },
  403: {
    description: "Not allowed for this role or credential.",
    content: { "application/json": { schema: ErrorBody } },
  },
  404: {
    description: "No such member or invitation.",
    content: { "application/json": { schema: ErrorBody } },
  },
};

/** Making someone an editor past the plan's number of them (docs/adr/0116). */
const editorLimit = {
  409: {
    description:
      "`editor_limit_reached`: the Account has as many people who edit as its plan allows (docs/adr/0116), counting invitations waiting. Viewers don't count.",
    content: { "application/json": { schema: ErrorBody } },
  },
};

/** The longest Workspace slug: a name's first 40 characters, and room for `-2` and up. */
export const MAX_WORKSPACE_SLUG = 48;

/**
 * A Workspace's slug: lowercase letters and digits in words joined by single hyphens, such as
 * `maple-court`, unique within its Account. Never shaped like an ID, so an Account key's
 * `workspace` can't mean both (docs/adr/0062).
 */
export const WorkspaceSlug = z
  .string()
  .max(MAX_WORKSPACE_SLUG)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lowercase letters, digits and single hyphens")
  .refine((slug) => !isUuid(slug), "A slug can't look like a Workspace ID")
  .openapi({ example: "maple-court" });

export const renameWorkspace = createRoute({
  method: "patch",
  path: "/v1/workspace",
  summary: "Rename the Workspace the request acts in, or change its slug (its Managers, signed in)",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z
            .strictObject({
              name: z.string().trim().min(1).max(100).optional(),
              slug: WorkspaceSlug.optional(),
            })
            .refine((body) => body.name !== undefined || body.slug !== undefined, {
              message: "Give a name or a slug",
            }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "The Workspace as it now is.",
      content: {
        "application/json": {
          schema: z.object({ workspaceId: z.string(), name: z.string(), slug: z.string() }),
        },
      },
    },
    409: {
      description: "`slug_taken`: another Workspace of the Account has that slug.",
      content: { "application/json": { schema: ErrorBody } },
    },
    ...errors,
  },
});

/**
 * A Workspace the signed-in person works in, and their Role in it: as a Member, or as a Manager
 * because they're an Owner or Admin of its Account (`accountRole` set).
 */
export const WorkspaceMembership = z
  .object({
    workspaceId: z.string(),
    name: z.string(),
    role: Role,
    accountId: z.string(),
    accountRole: AccountRole.nullable(),
  })
  .openapi("WorkspaceMembership");

export const listWorkspaces = createRoute({
  method: "get",
  path: "/v1/workspaces",
  summary:
    "The Workspaces the signed-in person works in: those they're a Member of, and every Workspace of an Account they own or administer (sign in; API keys can't)",
  responses: {
    200: {
      description: "Workspaces sorted by name.",
      content: {
        "application/json": { schema: z.object({ workspaces: z.array(WorkspaceMembership) }) },
      },
    },
    ...errors,
  },
});

export const listMembers = createRoute({
  method: "get",
  path: "/v1/members",
  summary: "The Workspace's members and their roles",
  responses: {
    200: {
      description: "Members, oldest first.",
      content: { "application/json": { schema: z.object({ members: z.array(Member) }) } },
    },
    ...errors,
  },
});

/** Who the caller is in their Workspace: what `livery login` shows before it stores a key. */
export const CurrentMember = z
  .object({
    workspaceId: z.string(),
    /** The Workspace's name, so a person in several can tell which one a key is for. */
    workspaceName: z.string(),
    /** Its slug: what an Account key may name it by, shown as "Workspace ID for developers". */
    workspaceSlug: z.string(),
    memberId: z.string(),
    role: Role,
    /** Their role in the Workspace's Account, when that is what makes them a Manager here. */
    accountRole: AccountRole.nullable(),
    /** The developer key the request used; null when signed in. */
    keyId: z.string().nullable(),
  })
  .openapi("CurrentMember");

export const getCurrentMember = createRoute({
  method: "get",
  path: "/v1/me",
  summary: "The calling member, their Workspace and role (developer keys and signed-in members)",
  responses: {
    200: {
      description: "The calling member.",
      content: { "application/json": { schema: CurrentMember } },
    },
    ...errors,
  },
});

export const Invitation = z
  .object({
    invitationId: z.string(),
    email: z.string(),
    role: Role,
    /** Set when joining also makes them an Admin of the Workspace's Account. */
    accountRole: z.literal("admin").optional(),
    expiresAt: z.string(),
  })
  .openapi("Invitation");

export const createWorkspace = createRoute({
  method: "post",
  path: "/v1/workspaces",
  summary:
    "Create a Workspace in an Account (its Owners and Admins, signed in, or an Account developer key naming no Workspace), and invite its first person",
  description:
    "Someone who is an Owner or Admin of one Account only may leave out `accountId`; an Account developer key creates in its own Account. The Workspace starts with the Account's Theme and its common Templates. Without `slug`, it gets one made from the name. With `invite`, the invitation is sent as `POST /v1/invitations` sends it (docs/adr/0068); a test key sends none (403 `test_key`), and an invitation that can't be sent leaves no Workspace.",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            name: z.string().trim().min(1).max(100),
            /** Unique within the Account; made from the name when left out. */
            slug: WorkspaceSlug.optional(),
            accountId: z.string().optional(),
            /** Someone to invite into it, as its Manager, Editor or Viewer. */
            invite: z.strictObject({ email: z.email(), role: Role }).optional(),
          }),
        },
      },
    },
  },
  responses: {
    201: {
      description: "The new Workspace, and the invitation when one was asked for.",
      content: {
        "application/json": {
          schema: z.object({
            workspaceId: z.string(),
            name: z.string(),
            slug: z.string(),
            accountId: z.string(),
            invitation: Invitation.optional(),
          }),
        },
      },
    },
    409: {
      description:
        "`workspace_limit_reached`: the Account has as many Workspaces as its plan allows (docs/adr/0054). `slug_taken`: another Workspace of the Account has that slug. `editor_limit_reached`: the first person invited would edit, and the Account has as many people who edit as its plan allows (docs/adr/0116); nothing was made.",
      content: { "application/json": { schema: ErrorBody } },
    },
    ...errors,
  },
});

export const inviteMember = createRoute({
  method: "post",
  path: "/v1/invitations",
  summary:
    "Invite someone by email with a role (Managers). With `accountRole: \"admin\"` (the Account's Owners and Admins, signed in), joining also makes them an Admin of the Workspace's Account",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            email: z.email(),
            role: Role,
            accountRole: z.literal("admin").optional(),
          }),
        },
      },
    },
  },
  responses: {
    201: {
      description: "The invitation. The invitee is emailed a link to accept it in the editor.",
      content: { "application/json": { schema: Invitation } },
    },
    ...errors,
    ...editorLimit,
  },
});

export const acceptInvitation = createRoute({
  method: "post",
  path: "/v1/invitations/{invitationId}/accept",
  summary: "Accept an invitation as the signed-in person, whose verified email must match",
  request: { params: z.object({ invitationId: z.string() }) },
  responses: {
    200: {
      description: "The new membership.",
      content: {
        "application/json": { schema: Member.extend({ workspaceId: z.string() }) },
      },
    },
    ...errors,
  },
});

/** What the invitee sees before accepting: the Workspace they'd join, by name, and as what. */
export const ReceivedInvitation = z
  .object({
    workspaceName: z.string(),
    role: Role,
    email: z.string(),
    expiresAt: z.string(),
  })
  .openapi("ReceivedInvitation");

export const getInvitation = createRoute({
  method: "get",
  path: "/v1/invitations/{invitationId}",
  summary:
    "A pending invitation, read by the signed-in person it is for (verified email must match; no Workspace header)",
  request: { params: z.object({ invitationId: z.string() }) },
  responses: {
    200: {
      description: "The invitation.",
      content: { "application/json": { schema: ReceivedInvitation } },
    },
    ...errors,
  },
});

/**
 * Where an invitation stands: `pending` until joined, cancelled or past its `expiresAt`
 * (docs/adr/0075).
 */
export const INVITATION_STATES = ["pending", "accepted", "cancelled", "expired"] as const;

/**
 * What the invitation link's page shows to whoever holds the link (docs/adr/0075): who invited
 * whom to which Workspace, and whether the address already signs in to Livery.
 */
export const InvitationLink = z
  .object({
    workspaceId: z.string(),
    workspaceName: z.string(),
    /** Who sent it: their name, else their email. */
    inviter: z.string(),
    role: Role,
    /** Set when joining also makes them an Admin of the Workspace's Account. */
    accountRole: z.literal("admin").optional(),
    email: z.string(),
    expiresAt: z.string(),
    state: z.enum(INVITATION_STATES),
    /** No one signs in with `email` yet: joining asks for their name and makes their sign-in. */
    newPerson: z.boolean(),
    /**
     * The address signs in with a password it never proved: joining proves it, and from then on
     * they sign in with emailed links (docs/adr/0024).
     */
    endsPassword: z.boolean(),
    /** Who this browser is signed in as, if anyone. */
    signedInAs: z.string().nullable(),
  })
  .openapi("InvitationLink");

/** The secret in the invitation email's link (after `#`), which only that email holds. */
const invitationToken = z.string().min(1).max(200);

export const openInvitation = createRoute({
  method: "post",
  path: "/v1/invitations/{invitationId}/open",
  summary:
    "Read an invitation with the token from its email's link, signed in or not (docs/adr/0075). Changes nothing",
  request: {
    params: z.object({ invitationId: z.string() }),
    body: {
      required: true,
      content: { "application/json": { schema: z.strictObject({ token: invitationToken }) } },
    },
  },
  responses: {
    200: {
      description: "The invitation, in any state.",
      content: { "application/json": { schema: InvitationLink } },
    },
    ...errors,
  },
});

export const joinInvitation = createRoute({
  method: "post",
  path: "/v1/invitations/{invitationId}/join",
  summary:
    "Join the invitation's Workspace with the token from its email's link (docs/adr/0075). Signs this browser in as the invitee (making their sign-in, with `name`, when they have none), proving their email as an emailed sign-in link does",
  request: {
    params: z.object({ invitationId: z.string() }),
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({
            token: invitationToken,
            /** The new person's name; asked only when `newPerson`. */
            name: z.string().trim().max(100).optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "The new membership. The response sets the invitee's session cookie.",
      content: {
        "application/json": { schema: Member.extend({ workspaceId: z.string() }) },
      },
    },
    409: {
      description:
        "The invitation was already used (`invitation_accepted`), cancelled (`invitation_cancelled`) or has expired (`invitation_expired`).",
      content: { "application/json": { schema: ErrorBody } },
    },
    ...errors,
  },
});

export const listInvitations = createRoute({
  method: "get",
  path: "/v1/invitations",
  summary: "Invitations no one has accepted yet (Managers)",
  responses: {
    200: {
      description: "Pending invitations, oldest first.",
      content: { "application/json": { schema: z.object({ invitations: z.array(Invitation) }) } },
    },
    ...errors,
  },
});

export const cancelInvitation = createRoute({
  method: "delete",
  path: "/v1/invitations/{invitationId}",
  summary: "Cancel a pending invitation; its link stops working (Managers)",
  request: { params: z.object({ invitationId: z.string() }) },
  responses: {
    204: { description: "Cancelled." },
    ...errors,
  },
});

export const resendInvitation = createRoute({
  method: "post",
  path: "/v1/invitations/{invitationId}/resend",
  summary:
    "Send a pending invitation again: a new invitation with the same email and role, emailed with a new link, and the old link stops working (Managers)",
  request: { params: z.object({ invitationId: z.string() }) },
  responses: {
    201: {
      description: "The new invitation, which takes the old one's place.",
      content: { "application/json": { schema: Invitation } },
    },
    ...errors,
    ...editorLimit,
  },
});

const memberParam = z.object({ memberId: z.string() });

export const updateMemberRole = createRoute({
  method: "patch",
  path: "/v1/members/{memberId}",
  summary:
    "Change a member's role (Managers). The Account's Owners and Admins have no membership here to change; change their Account role instead",
  request: {
    params: memberParam,
    body: { required: true, content: { "application/json": { schema: z.object({ role: Role }) } } },
  },
  responses: {
    200: { description: "The member.", content: { "application/json": { schema: Member } } },
    ...errors,
    ...editorLimit,
  },
});

export const removeMember = createRoute({
  method: "delete",
  path: "/v1/members/{memberId}",
  summary: "Remove a member; their developer keys stop working",
  request: { params: memberParam },
  responses: {
    204: { description: "Removed." },
    ...errors,
  },
});

export type CurrentMember = z.infer<typeof CurrentMember>;
export type Role = z.infer<typeof Role>;
export type AccountRole = z.infer<typeof AccountRole>;
export type Member = z.infer<typeof Member>;
export type Invitation = z.infer<typeof Invitation>;
export type ReceivedInvitation = z.infer<typeof ReceivedInvitation>;
export type InvitationLink = z.infer<typeof InvitationLink>;
export type InvitationState = (typeof INVITATION_STATES)[number];
export type WorkspaceMembership = z.infer<typeof WorkspaceMembership>;
