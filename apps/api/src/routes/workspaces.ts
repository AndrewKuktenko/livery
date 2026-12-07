import {
  acceptInvitation,
  cancelInvitation,
  resendInvitation,
  createWorkspace,
  getCurrentMember,
  getInvitation,
  inviteMember,
  joinInvitation,
  listInvitations,
  listMembers,
  listWorkspaces,
  openInvitation,
  removeMember,
  renameWorkspace,
  updateMemberRole,
  type AccountRole,
} from "@livery/contract";
import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { AuthError, type Auth } from "../auth/better-auth.ts";
import {
  INVITATION_LINK_ROUTES,
  requirePermission,
  requireSignedIn,
  requireSignedInOrAccountKey,
  signedInUserId,
} from "../auth/middleware.ts";
import { accountRoleCan } from "../auth/roles.ts";
import { sendDeliveries } from "../common-publish.ts";
import { deliveriesForNewWorkspace } from "../common-templates.ts";
import { errorBody, type App, type AppDeps, type AppEnv } from "../context.ts";
import { withWorkspace, type Database } from "../db/client.ts";
import { testAddresses, workspaces } from "../db/schema.ts";
import { checkEditorRoom, EditorLimitError, editsWith, WorkspaceLimitError } from "../plans.ts";
import {
  accountRoleOf,
  createWorkspace as createAccountWorkspace,
  removeWorkspace,
  SlugTakenError,
  slugTaken,
} from "../workspaces.ts";

/** The Workspace's name, slug and Account, read in its own transaction. */
async function workspaceRow(db: Database, workspaceId: string) {
  const [row] = await withWorkspace(db, workspaceId, (tx) =>
    tx
      .select({ name: workspaces.name, slug: workspaces.slug, accountId: workspaces.accountId })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId)),
  );
  if (!row) throw new Error(`No Workspace ${workspaceId}, though the request acts in it`);
  return row;
}

const NOT_AN_ADMIN = {
  refused: 403 as const,
  body: errorBody("forbidden", "Only an Account's Owners and Admins create Workspaces"),
};

/**
 * Who creates a Workspace, and in which Account: an Account developer key in its own Account, or
 * a signed-in Owner or Admin in the one they name (or their only one), or why not.
 */
async function creatorOf(
  c: Context<AppEnv>,
  db: Database,
  auth: Auth,
  named: string | undefined,
): Promise<
  | {
      accountId: string;
      userId: string;
      accountMemberId: string;
      role: AccountRole;
      keyId: string | undefined;
    }
  | { refused: 400 | 403; body: ReturnType<typeof errorBody> }
> {
  const principal = c.get("principal");
  if (principal.kind === "account_key") {
    if (named !== undefined && named !== principal.accountId) return NOT_AN_ADMIN;
    if (!accountRoleCan(principal.accountRole, "createWorkspaces")) return NOT_AN_ADMIN;
    const { accountId, userId, accountMemberId, accountRole: role, keyId } = principal;
    return { accountId, userId, accountMemberId, role, keyId };
  }
  const userId = signedInUserId(c);
  const theirs = (await auth.listAccounts(userId)).filter((account) =>
    accountRoleCan(account.role, "createWorkspaces"),
  );
  const account = named ? theirs.find((a) => a.accountId === named) : theirs[0];
  if (!account) return NOT_AN_ADMIN;
  if (!named && theirs.length > 1) {
    return {
      refused: 400,
      body: errorBody("invalid_request", "You manage several Accounts: name one with accountId"),
    };
  }
  const creator = await accountRoleOf(db, account.accountId, userId);
  if (!creator) throw new Error("listAccounts named an Account the person has no role in");
  return { accountId: account.accountId, userId, ...creator, keyId: undefined };
}

/**
 * The plan's refusal of one more editor (docs/adr/0116), or undefined when `newcomer` counts
 * already or there's room. The routes answer it as 409.
 */
export async function editorLimitReached(
  db: Database,
  auth: Auth,
  accountId: string,
  newcomer: Parameters<typeof checkEditorRoom>[3],
): Promise<EditorLimitError | undefined> {
  try {
    await checkEditorRoom(db, auth, accountId, newcomer);
    return undefined;
  } catch (error) {
    if (error instanceof EditorLimitError) return error;
    throw error;
  }
}

/** Better Auth reads the session from the cookie; pass it nothing else. */
export function sessionHeaders(c: Context<AppEnv>): Headers {
  return new Headers({ cookie: c.req.header("cookie") ?? "" });
}

/** Turns a Better Auth refusal into the standard error body. */
export function authErrorResponse(c: Context<AppEnv>, error: unknown) {
  if (!(error instanceof AuthError)) throw error;
  const body = errorBody(error.code, error.message);
  // One literal status per call, so each matches a response declared in the contract.
  if (error.status === 400) return c.json(body, 400);
  if (error.status === 401) return c.json(body, 401);
  if (error.status === 403) return c.json(body, 403);
  return c.json(body, 404);
}

/**
 * Workspaces and their members. Creating a Workspace takes a signed-in Owner or Admin of its
 * Account, or their Account developer key (docs/adr/0068); changing members takes a signed-in
 * Manager (docs/adr/0048).
 */
export function registerWorkspaceRoutes(app: App, deps: AppDeps, auth: Auth): void {
  const { db } = deps;
  app.on("GET", "/v1/workspaces", requireSignedIn());
  app.on("POST", "/v1/workspaces", requireSignedInOrAccountKey());
  app.use("/v1/workspace", requireSignedIn(), requirePermission("renameWorkspace"));
  app.use("/v1/invitations", requireSignedIn(), requirePermission("manageMembers"));
  // An invitation email's link reads and joins with its token, signed in or not (ADR 0075).
  // The origins Better Auth trusts for sign-in: the API's, and the editor's.
  const ownSite = new Set(
    [deps.auth.baseUrl, deps.auth.editorUrl, ...(deps.auth.trustedOrigins ?? [])]
      .filter((url) => url !== undefined)
      .map((url) => new URL(url).origin),
  );
  app.use(
    "/v1/invitations/*",
    createMiddleware<AppEnv>(async (c, next) => {
      if (
        !INVITATION_LINK_ROUTES.some(([m, path]) => m === c.req.method && path.test(c.req.path))
      ) {
        return requireSignedIn()(c, next);
      }
      // Only Livery's own pages join, so no other site can sign a browser in as its invitee.
      if (!ownSite.has(c.req.header("origin") ?? "")) {
        return c.json(errorBody("forbidden", "Open the invitation from its email's link"), 403);
      }
      return next();
    }),
  );
  app.on("DELETE", "/v1/invitations/*", requirePermission("manageMembers"));
  app.on("POST", "/v1/invitations/:invitationId/resend", requirePermission("manageMembers"));
  app.on(
    ["PATCH", "DELETE"],
    "/v1/members/*",
    requireSignedIn(),
    requirePermission("manageMembers"),
  );

  app.openapi(createWorkspace, async (c) => {
    const { name, slug, accountId: named, invite } = c.req.valid("json");
    const creator = await creatorOf(c, db, auth, named);
    if ("refused" in creator) {
      return creator.refused === 400 ? c.json(creator.body, 400) : c.json(creator.body, 403);
    }
    const { accountId, userId } = creator;
    // Checked before the Workspace exists, so a refused invitation leaves nothing half made.
    const principal = c.get("principal");
    if (invite && principal.kind === "account_key" && principal.mode === "test") {
      return c.json(
        errorBody(
          "test_key",
          "A test key never emails anyone, so it sends no invitation: leave invite out, or use a live key",
        ),
        403,
      );
    }
    if (invite) {
      const email = invite.email.toLowerCase();
      const people = await auth.listAccountPeople(accountId);
      if (people.some((p) => p.accountRole !== null && p.email.toLowerCase() === email)) {
        return c.json(
          errorBody(
            "invalid_request",
            `${email} already manages every Workspace as an Owner or Admin of the Account`,
          ),
          400,
        );
      }
      if (editsWith(invite.role)) {
        const full = await editorLimitReached(db, auth, accountId, { email });
        if (full) return c.json(errorBody(full.code, full.message), 409);
      }
    }
    let made: { workspaceId: string; slug: string };
    try {
      made = await createAccountWorkspace(db, accountId, name, slug);
    } catch (error) {
      if (error instanceof WorkspaceLimitError || error instanceof SlugTakenError) {
        return c.json(errorBody(error.code, error.message), 409);
      }
      throw error;
    }
    const { workspaceId } = made;
    // The creator manages it through their Account; the audit log records the creation as theirs.
    c.set("workspaceId", workspaceId);
    c.set("principal", {
      kind: "member",
      workspaceId,
      memberId: creator.accountMemberId,
      userId,
      role: "manager",
      accountRole: creator.role,
      keyId: creator.keyId,
    });
    // An invitation that can't be sent takes the new Workspace with it (every row of it goes
    // with its own), so a retry with the same slug makes it again rather than finding it taken.
    let invitation: Awaited<ReturnType<Auth["invite"]>> | undefined;
    try {
      invitation = invite ? await auth.invite({ userId }, workspaceId, invite) : undefined;
    } catch (error) {
      await removeWorkspace(db, accountId, workspaceId);
      return authErrorResponse(c, error);
    }
    // It gets the Account's common Templates that go to every Workspace (docs/adr/0060).
    await sendDeliveries(deps.jobs, await deliveriesForNewWorkspace(db, accountId, workspaceId));
    return c.json(
      { workspaceId, name, slug: made.slug, accountId, ...(invitation && { invitation }) },
      201,
    );
  });

  app.openapi(renameWorkspace, async (c) => {
    const { name, slug } = c.req.valid("json");
    const workspaceId = c.get("workspaceId");
    const current = await workspaceRow(db, workspaceId);
    if (slug !== undefined && (await slugTaken(db, current.accountId, workspaceId, slug))) {
      return c.json(
        errorBody("slug_taken", `Another workspace in this account is already "${slug}"`),
        409,
      );
    }
    const [updated] = await withWorkspace(db, workspaceId, (tx) =>
      tx
        .update(workspaces)
        .set({ ...(name === undefined ? {} : { name }), ...(slug === undefined ? {} : { slug }) })
        .where(eq(workspaces.id, workspaceId))
        .returning({ name: workspaces.name, slug: workspaces.slug }),
    );
    return c.json({ workspaceId, ...updated! }, 200);
  });

  app.openapi(listWorkspaces, async (c) => {
    return c.json({ workspaces: await auth.listWorkspaces(signedInUserId(c)) }, 200);
  });

  app.openapi(getCurrentMember, async (c) => {
    const principal = c.get("principal");
    // The middleware lets only members reach a Workspace route: SDK keys and people without a
    // Workspace are refused before this runs.
    if (principal.kind !== "member") throw new Error("Only members reach /v1/me");
    const { workspaceId, memberId, role, accountRole, keyId } = principal;
    const workspace = await workspaceRow(db, workspaceId);
    return c.json(
      {
        workspaceId,
        workspaceName: workspace.name,
        workspaceSlug: workspace.slug,
        memberId,
        role,
        accountRole: accountRole ?? null,
        keyId: keyId ?? null,
      },
      200,
    );
  });

  app.openapi(listMembers, async (c) => {
    return c.json({ members: await auth.listMembers(c.get("workspaceId")) }, 200);
  });

  app.openapi(inviteMember, async (c) => {
    // Only who may make an Account admin invites one (docs/adr/0087).
    const principal = c.get("principal");
    if (
      c.req.valid("json").accountRole &&
      !(principal.kind === "member" && principal.accountRole)
    ) {
      return c.json(
        errorBody("forbidden", "Only the account's owners and admins can invite an account admin."),
        403,
      );
    }
    const invitee = c.req.valid("json");
    if (editsWith(invitee.role, invitee.accountRole)) {
      const { accountId } = await workspaceRow(db, c.get("workspaceId"));
      const full = await editorLimitReached(db, auth, accountId, { email: invitee.email });
      if (full) return c.json(errorBody(full.code, full.message), 409);
    }
    try {
      const invitation = await auth.invite(
        { userId: signedInUserId(c) },
        c.get("workspaceId"),
        invitee,
      );
      return c.json(invitation, 201);
    } catch (error) {
      return authErrorResponse(c, error);
    }
  });

  app.openapi(listInvitations, async (c) => {
    return c.json({ invitations: await auth.listInvitations(c.get("workspaceId")) }, 200);
  });

  app.openapi(cancelInvitation, async (c) => {
    try {
      await auth.cancelInvitation(c.get("workspaceId"), c.req.valid("param").invitationId);
      return c.body(null, 204);
    } catch (error) {
      return authErrorResponse(c, error);
    }
  });

  app.openapi(resendInvitation, async (c) => {
    // An expired invitation counted no longer: sending it again makes an editor again.
    const workspaceId = c.get("workspaceId");
    const { invitationId } = c.req.valid("param");
    const waiting = (await auth.listInvitations(workspaceId)).find(
      (invitation) => invitation.invitationId === invitationId,
    );
    if (waiting && editsWith(waiting.role, waiting.accountRole)) {
      const { accountId } = await workspaceRow(db, workspaceId);
      const full = await editorLimitReached(db, auth, accountId, { email: waiting.email });
      if (full) return c.json(errorBody(full.code, full.message), 409);
    }
    try {
      const principal = c.get("principal");
      const invitation = await auth.resendInvitation(
        {
          userId: signedInUserId(c),
          inAccount: principal.kind === "member" && Boolean(principal.accountRole),
        },
        c.get("workspaceId"),
        c.req.valid("param").invitationId,
      );
      return c.json(invitation, 201);
    } catch (error) {
      return authErrorResponse(c, error);
    }
  });

  app.openapi(getInvitation, async (c) => {
    try {
      const invitation = await auth.getInvitation(
        sessionHeaders(c),
        c.req.valid("param").invitationId,
      );
      return c.json(invitation, 200);
    } catch (error) {
      return authErrorResponse(c, error);
    }
  });

  app.openapi(openInvitation, async (c) => {
    try {
      const invitation = await auth.openInvitation(
        sessionHeaders(c),
        c.req.valid("param").invitationId,
        c.req.valid("json").token,
      );
      return c.json(invitation, 200);
    } catch (error) {
      return authErrorResponse(c, error);
    }
  });

  app.openapi(joinInvitation, async (c) => {
    try {
      const { member, userId, cookies } = await auth.joinInvitation(
        sessionHeaders(c),
        c.req.valid("param").invitationId,
        c.req.valid("json"),
      );
      for (const cookie of cookies) c.header("set-cookie", cookie, { append: true });
      // The audit log records the join as the new Member's.
      c.set("workspaceId", member.workspaceId);
      c.set("principal", {
        kind: "member",
        workspaceId: member.workspaceId,
        memberId: member.memberId,
        userId,
        role: member.role,
        keyId: undefined,
      });
      return c.json(member, 200);
    } catch (error) {
      if (error instanceof AuthError && error.status === 409) {
        return c.json(errorBody(error.code, error.message), 409);
      }
      return authErrorResponse(c, error);
    }
  });

  app.openapi(acceptInvitation, async (c) => {
    try {
      const member = await auth.acceptInvitation(
        sessionHeaders(c),
        c.req.valid("param").invitationId,
      );
      c.set("workspaceId", member.workspaceId);
      c.set("principal", {
        kind: "member",
        workspaceId: member.workspaceId,
        memberId: member.memberId,
        userId: signedInUserId(c),
        role: member.role,
        keyId: undefined,
      });
      return c.json(member, 200);
    } catch (error) {
      return authErrorResponse(c, error);
    }
  });

  app.openapi(updateMemberRole, async (c) => {
    const { role } = c.req.valid("json");
    if (editsWith(role)) {
      const { accountId } = await workspaceRow(db, c.get("workspaceId"));
      const { memberId } = c.req.valid("param");
      const full = await editorLimitReached(db, auth, accountId, { memberId });
      if (full) return c.json(errorBody(full.code, full.message), 409);
    }
    try {
      const member = await auth.updateMemberRole(
        c.get("workspaceId"),
        c.req.valid("param").memberId,
        c.req.valid("json").role,
      );
      return c.json(member, 200);
    } catch (error) {
      return authErrorResponse(c, error);
    }
  });

  app.openapi(removeMember, async (c) => {
    try {
      const workspaceId = c.get("workspaceId");
      const { memberId } = c.req.valid("param");
      await auth.removeMember(workspaceId, memberId);
      await withWorkspace(db, workspaceId, (tx) =>
        tx
          .delete(testAddresses)
          .where(
            and(eq(testAddresses.workspaceId, workspaceId), eq(testAddresses.memberId, memberId)),
          ),
      );
      return c.body(null, 204);
    } catch (error) {
      return authErrorResponse(c, error);
    }
  });
}
