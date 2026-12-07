import {
  WORKSPACE_HEADER,
  dismissGettingStarted,
  getSignInOptions,
  isUuid,
  joinInvitation,
  openInvitation,
  previewCommonTemplate,
  previewPublishRequest,
  removeTestAddress,
  sendEmail,
  sendTest,
  addTestAddress,
  cancelInvitation,
  resendInvitation,
  inviteMember,
  ACCOUNT_COMMON_ROUTES,
  ACCOUNT_FIELD_ROUTES,
  ACCOUNT_SECTION_ROUTES,
  type AccountRole,
  type Role,
} from "@livery/contract";
import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { accountOfPath, insertAccountAuditEvent } from "../account-audit.ts";
import { auditDetail, impliedWrites, insertAuditEvent } from "../audit.ts";
import { errorBody, type AppEnv, type Principal } from "../context.ts";
import { withAccount, withWorkspace, type Database } from "../db/client.ts";
import { accountMembers, members, workspaces } from "../db/schema.ts";
import { delegatedPrincipal } from "./delegation.ts";
import {
  AUTH_BASE_PATH,
  EMAIL_CONFIRMATION_PATH,
  type Auth,
  type VerifiedKey,
} from "./better-auth.ts";
import { CONFIRM_PATH } from "../routes/test-sends.ts";
import { isAccountRole, isRole, roleCan, type Permission } from "./roles.ts";

/** Routes a signed-in person may call without naming a Workspace. */
const PERSON_ROUTES: ReadonlyArray<[method: string, path: RegExp]> = [
  ["GET", /^\/v1\/workspaces$/],
  ["POST", /^\/v1\/email-confirmation$/],
  ["POST", /^\/v1\/workspaces$/],
  ["GET", /^\/v1\/accounts$/],
  ["GET", /^\/v1\/accounts\/[^/]+\/(workspaces|people|keys|plan|audit|invitations)$/],
  // Deleting the Account itself (docs/adr/0075).
  ["DELETE", /^\/v1\/accounts\/[^/]+$/],
  // Renaming it (its Owners).
  ["PATCH", /^\/v1\/accounts\/[^/]+$/],
  // How its Owners heard of Livery, asked once on Emails.
  ["GET", /^\/v1\/accounts\/[^/]+\/heard-from$/],
  ["PUT", /^\/v1\/accounts\/[^/]+\/heard-from$/],
  ["POST", /^\/v1\/accounts\/[^/]+\/keys$/],
  ["GET", /^\/v1\/accounts\/[^/]+\/sending$/],
  ["PATCH", /^\/v1\/accounts\/[^/]+\/sending$/],
  ["PUT", /^\/v1\/accounts\/[^/]+\/sending\/connection$/],
  ["DELETE", /^\/v1\/accounts\/[^/]+\/sending\/connection$/],
  ["POST", /^\/v1\/accounts\/[^/]+\/sending\/connection\/test$/],
  // The Account's own Sending domain (docs/adr/0078).
  ["GET", /^\/v1\/accounts\/[^/]+\/sending\/domain$/],
  ["PUT", /^\/v1\/accounts\/[^/]+\/sending\/domain$/],
  ["DELETE", /^\/v1\/accounts\/[^/]+\/sending\/domain$/],
  ["POST", /^\/v1\/accounts\/[^/]+\/sending\/domain\/check$/],
  ["DELETE", /^\/v1\/accounts\/[^/]+\/keys\/[^/]+$/],
  ["POST", /^\/v1\/accounts\/[^/]+\/keys\/[^/]+\/rotate$/],
  ["PATCH", /^\/v1\/accounts\/[^/]+\/people\/[^/]+$/],
  ["DELETE", /^\/v1\/accounts\/[^/]+\/people\/[^/]+$/],
  ["GET", /^\/v1\/accounts\/[^/]+\/detail-fields$/],
  ["POST", /^\/v1\/accounts\/[^/]+\/detail-fields$/],
  ["DELETE", /^\/v1\/accounts\/[^/]+\/detail-fields\/[^/]+$/],
  // The Theme new Workspaces start with, and its logo (docs/adr/0063).
  ["GET", /^\/v1\/accounts\/[^/]+\/(theme|images)$/],
  ["PUT", /^\/v1\/accounts\/[^/]+\/theme\/[^/]+$/],
  ["DELETE", /^\/v1\/accounts\/[^/]+\/theme\/[^/]+$/],
  ["POST", /^\/v1\/accounts\/[^/]+\/images$/],
  // Common Templates and common templates (docs/adr/0060).
  ...ACCOUNT_COMMON_ROUTES.map(routePattern),
  // The Account's own sections, for its common emails (docs/adr/0079).
  ...ACCOUNT_SECTION_ROUTES.map(routePattern),
  // The Account's fields, which every email of it can use.
  ...ACCOUNT_FIELD_ROUTES.map(routePattern),
  ["GET", /^\/v1\/invitations\/[^/]+$/],
  ["POST", /^\/v1\/invitations\/[^/]+\/accept$/],
  ["GET", /^\/v1\/assistant-consent$/],
  ["POST", /^\/v1\/assistant-consent$/],
  ["GET", /^\/v1\/connected-assistants$/],
  ["DELETE", /^\/v1\/connected-assistants\/[^/]+$/],
  ["GET", /^\/v1\/notification-settings$/],
  ["PATCH", /^\/v1\/notification-settings$/],
];

/** An Account itself, `/v1/accounts/{accountId}`, which its Owners delete. */
const ACCOUNT_ITSELF = /^\/v1\/accounts\/[^/]+$/;

/** A Workspace's invitations, sent and cancelled: its Account's log holds them too. */
const INVITATION_WRITES = [inviteMember, cancelInvitation, resendInvitation].map(routePattern);

/**
 * An invitation email's link reads and joins with the token it carries (docs/adr/0075): no
 * session or key needed, and a session that's there may be someone else's.
 */
export const INVITATION_LINK_ROUTES = [openInvitation, joinInvitation].map(routePattern);

/**
 * Routes an Account developer key calls without naming a Workspace: they act on its Account
 * itself (docs/adr/0068). Every other route still needs the key to name one.
 */
const ACCOUNT_KEY_ROUTES: ReadonlyArray<[method: string, path: RegExp]> = [
  ["POST", /^\/v1\/workspaces$/],
  // A platform defines the fields its app sends with every email.
  ...ACCOUNT_FIELD_ROUTES.map(routePattern),
];

/** The only routes a send key may call. */
const SEND_KEY_ROUTES: ReadonlyArray<[method: string, path: RegExp]> = [
  ["GET", /^\/v1\/bundle$/],
  ["GET", /^\/v1\/bundle\/files\/[^/]+$/],
  ["POST", /^\/v1\/alerts$/],
  ["POST", /^\/v1\/send$/],
];

/** A contract route's method and path as a pattern its `{params}` match one segment of. */
function routePattern(route: { method: string; path: string }): [method: string, path: RegExp] {
  const path = route.path.replaceAll(/[.]/g, "\\.").replaceAll(/\{\w+\}/g, "[^/]+");
  return [route.method.toUpperCase(), new RegExp(`^${path}$`)];
}

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * POST routes that only read: they render or check the drafts and store nothing. They need only
 * the `read` permission and are not written to the audit log.
 */
const READ_ONLY_POSTS: ReadonlyArray<[method: string, path: RegExp]> = [
  ["POST", /^\/v1\/preview$/],
  ["POST", /^\/v1\/checks$/],
  routePattern(previewPublishRequest),
];

/**
 * Writes a Viewer may make: test sends to themselves, and their own test addresses. They need the
 * `testSend` permission rather than `draft`.
 */
const TEST_SEND_WRITES: ReadonlyArray<[method: string, path: RegExp]> = [
  sendTest,
  addTestAddress,
  removeTestAddress,
].map(routePattern);

/** What the default policy asks of a member for this request. */
function defaultPermission(method: string, path: string): Permission {
  if (isRead(method, path)) return "read";
  return matches(TEST_SEND_WRITES, method, path) ? "testSend" : "draft";
}

function isRead(method: string, path: string): boolean {
  return READ_METHODS.has(method) || matches(READ_ONLY_POSTS, method, path);
}

function matches(routes: typeof PERSON_ROUTES, method: string, path: string): boolean {
  return routes.some(([m, pattern]) => m === method && pattern.test(path));
}

/**
 * Who acts in `workspaceId`, by member ID or person, with their current Role: a Member, or an
 * Owner or Admin of its Account, who acts as a Manager with no membership (docs/adr/0048). Their
 * own membership's ID stays theirs when they have one; otherwise their Account membership's ID
 * is their member ID here, as a CLI key they make here records it.
 */
export async function findMember(
  db: Database,
  workspaceId: string,
  where: { memberId: string } | { userId: string },
): Promise<
  { memberId: string; userId: string; role: Role; accountRole?: AccountRole } | undefined
> {
  if (!isUuid(workspaceId) || ("memberId" in where && !isUuid(where.memberId))) return undefined;
  return withWorkspace(db, workspaceId, async (tx) => {
    const [member] = await tx
      .select({ memberId: members.id, userId: members.userId, role: members.role })
      .from(members)
      .where(
        and(
          eq(members.workspaceId, workspaceId),
          "memberId" in where ? eq(members.id, where.memberId) : eq(members.userId, where.userId),
        ),
      );
    // Only the Workspace's own Account's rows are visible here (withWorkspace).
    const [inAccount] = await tx
      .select({ id: accountMembers.id, userId: accountMembers.userId, role: accountMembers.role })
      .from(accountMembers)
      .where(
        member
          ? eq(accountMembers.userId, member.userId)
          : "memberId" in where
            ? eq(accountMembers.id, where.memberId)
            : eq(accountMembers.userId, where.userId),
      );
    if (inAccount && isAccountRole(inAccount.role)) {
      return {
        memberId: member?.memberId ?? inAccount.id,
        userId: inAccount.userId,
        role: "manager" as const,
        accountRole: inAccount.role,
      };
    }
    return member && isRole(member.role) ? { ...member, role: member.role } : undefined;
  });
}

function deny(c: Context<AppEnv>, status: 400 | 401 | 403, code: string, message: string) {
  return c.json(errorBody(code, message), status);
}

/**
 * The Workspace a key acts in (docs/adr/0055). A Workspace key's own, refused (403
 * `workspace_mismatch`) if `?workspace=` (or `POST /v1/send`'s `workspace`) names another. An
 * Account key names one of its Account's Workspaces by ID or slug, in `?workspace=`, the
 * `livery-workspace` header, or `POST /v1/send`'s `workspace` field (docs/adr/0051): 400
 * `workspace_required` without one, 403 `workspace_not_in_account` for any other.
 */
async function keyWorkspace(
  c: Context<AppEnv>,
  db: Database,
  key: VerifiedKey,
): Promise<string | Response> {
  const named = c.req.query("workspace") || (await sendBodyWorkspace(c));
  if (key.scope === "workspace" && key.workspaceId) {
    if (named === undefined || named.toLowerCase() === key.workspaceId) return key.workspaceId;
    const own = await findWorkspace(db, key.accountId, named);
    if (own === key.workspaceId) return key.workspaceId;
    return deny(
      c,
      403,
      "workspace_mismatch",
      `This key belongs to another Workspace than "${named}"`,
    );
  }
  const workspace = named ?? c.req.header(WORKSPACE_HEADER);
  if (!workspace) {
    return deny(
      c,
      400,
      "workspace_required",
      `This is an Account key: name the Workspace with ?workspace= (its ID or slug) or the ${WORKSPACE_HEADER} header`,
    );
  }
  const found = await findWorkspace(db, key.accountId, workspace);
  if (!found) {
    return deny(
      c,
      403,
      "workspace_not_in_account",
      `This key's Account has no Workspace "${workspace}"`,
    );
  }
  return found;
}

/**
 * `POST /v1/send`'s `workspace` field, the Workspace a send names in its body. Hono keeps the
 * parsed body, so the route's validator reads the same one.
 */
async function sendBodyWorkspace(c: Context<AppEnv>): Promise<string | undefined> {
  if (c.req.method !== "POST" || c.req.path !== sendEmail.path) return undefined;
  const body: unknown = await c.req.json().catch(() => undefined);
  const named = (body as { workspace?: unknown } | undefined)?.workspace;
  return typeof named === "string" && named !== "" ? named : undefined;
}

/**
 * A Workspace of `accountId` by its ID or slug, or undefined. Other Accounts' Workspaces are
 * invisible here (withAccount), so naming one finds nothing.
 */
async function findWorkspace(
  db: Database,
  accountId: string,
  idOrSlug: string,
): Promise<string | undefined> {
  const [row] = await withAccount(db, accountId, (tx) =>
    tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(
        isUuid(idOrSlug)
          ? eq(workspaces.id, idOrSlug.toLowerCase())
          : eq(workspaces.slug, idOrSlug),
      ),
  );
  return row?.id;
}

/**
 * An Account key on one of `ACCOUNT_KEY_ROUTES`, naming no Workspace: a developer key acts as its
 * person while they're an Owner or Admin of the Account; a send key is refused.
 */
async function accountKeyPrincipal(
  c: Context<AppEnv>,
  db: Database,
  key: VerifiedKey,
): Promise<Principal | Response> {
  if (key.kind === "send") {
    return deny(c, 403, "forbidden", "Send keys only send, read published bundles and post alerts");
  }
  const memberId = key.memberId;
  const [row] =
    memberId && isUuid(memberId)
      ? await withAccount(db, key.accountId, (tx) =>
          tx
            .select({ userId: accountMembers.userId, role: accountMembers.role })
            .from(accountMembers)
            .where(
              and(eq(accountMembers.accountId, key.accountId), eq(accountMembers.id, memberId)),
            ),
        )
      : [];
  if (!row || !isAccountRole(row.role)) {
    return deny(
      c,
      401,
      "unauthorized",
      "This key's person is no longer an Owner or Admin of its Account",
    );
  }
  return {
    kind: "account_key",
    accountId: key.accountId,
    userId: row.userId,
    accountMemberId: memberId!,
    mode: key.mode,
    accountRole: row.role,
    keyId: key.keyId,
  };
}

/** A `Bearer` API key, or a session cookie (plus the `livery-workspace` header). */
async function resolvePrincipal(
  c: Context<AppEnv>,
  db: Database,
  auth: Auth,
): Promise<Principal | Response> {
  const authorization = c.req.header("authorization") ?? "";
  if (authorization.startsWith("Bearer ")) {
    const key = authorization.slice("Bearer ".length).trim();
    const verified = key ? await auth.verifyKey(key) : undefined;
    if (!verified) return deny(c, 401, "unauthorized", "Missing or unknown API key");
    if (
      verified.scope === "account" &&
      matches(ACCOUNT_KEY_ROUTES, c.req.method, c.req.path) &&
      !c.req.query("workspace") &&
      !c.req.header(WORKSPACE_HEADER)
    ) {
      return accountKeyPrincipal(c, db, verified);
    }
    const workspaceId = await keyWorkspace(c, db, verified);
    if (workspaceId instanceof Response) return workspaceId;
    if (verified.kind === "send") {
      return { kind: "send", workspaceId, keyId: verified.keyId, mode: verified.mode };
    }
    const member = verified.memberId
      ? await findMember(db, workspaceId, { memberId: verified.memberId })
      : undefined;
    if (!member) return deny(c, 401, "unauthorized", "This key's member left the Workspace");
    // An Account key's person acts here only as an Owner or Admin of its Account.
    if (verified.scope === "account" && !member.accountRole) {
      return deny(
        c,
        401,
        "unauthorized",
        "This key's person is no longer an Owner or Admin of its Account",
      );
    }
    return { kind: "member", workspaceId, ...member, keyId: verified.keyId };
  }

  const person = await auth.signedInUser(c.req.raw.headers);
  if (!person) return deny(c, 401, "unauthorized", "Sign in or send an API key");
  const workspaceId = c.req.header(WORKSPACE_HEADER);
  if (!workspaceId) return { kind: "person", ...person };
  const member = isUuid(workspaceId)
    ? await findMember(db, workspaceId, { userId: person.userId })
    : undefined;
  if (!member) return deny(c, 403, "forbidden", "You are not a member of this workspace");
  return { kind: "member", workspaceId, ...member, keyId: undefined };
}

/**
 * Resolves who is calling, then applies the default policy:
 * send keys reach only the bundle and alert routes; members may read and send themselves tests
 * (any role, Viewers included) and write drafts (Editors and Managers). Routes that need more
 * say so with `requirePermission()`.
 */
export function authenticate(db: Database, auth: Auth) {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (c.req.path.startsWith(`${AUTH_BASE_PATH}/`)) return next();
    // Opened from a confirmation email; the token in the link is the credential.
    if (c.req.path === CONFIRM_PATH) return next();
    // So is a "Confirm your email" link, with the browser's own session (docs/adr/0086).
    if (c.req.method === "GET" && c.req.path === EMAIL_CONFIRMATION_PATH) return next();
    // The sign-in page asks which providers are on before anyone has signed in (docs/adr/0115).
    if (c.req.method === "GET" && c.req.path === getSignInOptions.path) return next();
    // The token in an invitation email's link is the credential (routes/workspaces.ts).
    if (matches(INVITATION_LINK_ROUTES, c.req.method, c.req.path)) return next();

    // The remote MCP server's in-process calls carry the assistant's principal (actAs).
    const principal = delegatedPrincipal(c.req.raw) ?? (await resolvePrincipal(c, db, auth));
    if (principal instanceof Response) return principal;
    c.set("principal", principal);
    if (principal.kind !== "person" && principal.kind !== "account_key") {
      c.set("workspaceId", principal.workspaceId);
    }

    const { method, path } = c.req;
    if (principal.kind === "send" && !matches(SEND_KEY_ROUTES, method, path)) {
      return deny(
        c,
        403,
        "forbidden",
        "Send keys only send, read published bundles and post alerts",
      );
    }
    if (principal.kind === "person" && !matches(PERSON_ROUTES, method, path)) {
      return deny(
        c,
        400,
        "workspace_required",
        `Name a Workspace with the ${WORKSPACE_HEADER} header`,
      );
    }
    if (principal.kind === "member" && !roleCan(principal.role, defaultPermission(method, path))) {
      return deny(c, 403, "forbidden", "Your role can't do this");
    }
    return next();
  });
}

/** Refuses unless the caller is a member whose role has `permission`. */
export function requirePermission(permission: Permission) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const principal = c.get("principal");
    if (principal.kind !== "member" || !roleCan(principal.role, permission)) {
      return deny(c, 403, "forbidden", `Your role can't ${describe(permission)}`);
    }
    return next();
  });
}

/** The signed-in person's user ID, on a route `requireSignedIn()` gates. */
export function signedInUserId(c: Context<AppEnv>): string {
  const principal = c.get("principal");
  if (principal.kind === "send") throw new Error("requireSignedIn() lets no send key through");
  return principal.userId;
}

/**
 * Refuses API keys. Minting keys and changing members takes a signed-in
 * person, so a leaked CLI key can't create more keys or let anyone else in.
 */
export function requireSignedIn() {
  return createMiddleware<AppEnv>(async (c, next) => {
    const principal = c.get("principal");
    if (
      principal.kind === "send" ||
      principal.kind === "account_key" ||
      (principal.kind === "member" && principal.keyId)
    ) {
      return deny(c, 403, "forbidden", "Sign in to do this; API keys can't");
    }
    return next();
  });
}

/**
 * Lets through a signed-in person, as `requireSignedIn()` does, and an Account developer key
 * naming no Workspace (docs/adr/0068): a platform creates its clients' Workspaces by API.
 */
export function requireSignedInOrAccountKey() {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (c.get("principal").kind === "account_key") return next();
    return requireSignedIn()(c, next);
  });
}

/**
 * Records every successful write in the audit log, with the member and/or key that made it,
 * and what it wrote (`auditDetail`, docs/adr/0025). A draft save that
 * follows the same person's save of the same field folds into that entry (`insertAuditEvent`).
 * Runs after the route, so a write whose audit row fails to insert still happened; the request
 * then fails with 500 and the error is logged.
 */
export function recordWrites(db: Database) {
  return createMiddleware<AppEnv>(async (c, next) => {
    await next();
    if (isRead(c.req.method, c.req.path) || c.res.status >= 400) return;
    // Send keys' alert batches are telemetry, not edits; they're stored in alert_events already.
    if (c.req.path === "/v1/alerts") return;
    // Dismissing Getting started is the person's own, not a change to the Workspace.
    if (c.req.path === dismissGettingStarted.path) return;
    // A send names its recipient; the Sent log keeps that for 30 days, the audit log would forever.
    if (c.req.path === sendEmail.path) return;
    const principal = c.get("principal") as Principal | undefined;
    if (!principal) return;
    // A write to an Account itself goes in the Account's log, never a Workspace's (ADR 0073).
    const accountId = accountOfPath(c.req.path);
    // A deleted Account's log went with it; routes/accounts.ts logs the deletion itself.
    if (accountId !== undefined && c.req.method === "DELETE" && ACCOUNT_ITSELF.test(c.req.path)) {
      return;
    }
    if (accountId !== undefined) {
      if (principal.kind === "send") return;
      // A common Template's preview stores nothing.
      if (matches([routePattern(previewCommonTemplate)], c.req.method, c.req.path)) return;
      await insertAccountAuditEvent(db, {
        accountId,
        userId: principal.userId,
        keyId: principal.kind === "person" ? null : (principal.keyId ?? null),
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        body: auditDetail(c).body,
      });
      return;
    }
    if (principal.kind === "person" || principal.kind === "account_key") return;
    // A Workspace made is in its own log (the route made its creator its Manager) and its Account's.
    if (c.req.method === "POST" && c.req.path === "/v1/workspaces" && principal.kind === "member") {
      await insertAccountAuditEvent(db, {
        accountId: await accountOfWorkspace(db, principal.workspaceId),
        userId: principal.userId,
        keyId: principal.keyId ?? null,
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        body: auditDetail(c).body,
      });
    }
    // So is an invitation, sent or cancelled: the Account's Activity says who joins where.
    if (principal.kind === "member" && matches(INVITATION_WRITES, c.req.method, c.req.path)) {
      await insertAccountAuditEvent(db, {
        accountId: await accountOfWorkspace(db, principal.workspaceId),
        userId: principal.userId,
        keyId: principal.keyId ?? null,
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        body: { ...auditDetail(c).body, workspaceId: principal.workspaceId },
      });
    }
    const detail = auditDetail(c);
    const who = {
      workspaceId: principal.workspaceId,
      memberId: principal.kind === "member" ? principal.memberId : null,
      keyId: principal.keyId ?? null,
      assistantName: principal.kind === "member" ? (principal.assistant?.name ?? null) : null,
    };
    await withWorkspace(db, principal.workspaceId, async (tx) => {
      // Before the write's own entry, so that entry stays the caller's last and folds as usual.
      for (const implied of impliedWrites(c)) {
        await insertAuditEvent(tx, {
          ...who,
          ...implied,
          status: implied.method === "DELETE" ? 204 : 200,
          body: null,
        });
      }
      await insertAuditEvent(tx, {
        ...who,
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        ...detail,
      });
    });
  });
}

async function accountOfWorkspace(db: Database, workspaceId: string): Promise<string> {
  const [row] = await withWorkspace(db, workspaceId, (tx) =>
    tx
      .select({ accountId: workspaces.accountId })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId)),
  );
  if (!row) throw new Error(`No Workspace ${workspaceId}`);
  return row.accountId;
}

const DESCRIPTIONS: Record<Permission, string> = {
  read: "read this Workspace",
  testSend: "send test emails",
  draft: "edit drafts",
  send: "send emails",
  publish: "publish",
  rollback: "roll back",
  manageKeys: "manage keys",
  manageMembers: "manage members",
  readAudit: "read the audit log",
  manageSettings: "change Workspace settings",
  renameWorkspace: "rename the Workspace",
  manageSending: "change how this Workspace sends",
};

function describe(permission: Permission): string {
  return DESCRIPTIONS[permission];
}
