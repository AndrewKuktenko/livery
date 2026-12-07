import {
  createAccountKey,
  createApiKey,
  isUuid,
  listAccountKeys,
  listApiKeys,
  revokeAccountKey,
  revokeApiKey,
  rotateAccountKey,
  rotateApiKey,
  type ApiKey,
} from "@livery/contract";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { Auth } from "../auth/better-auth.ts";
import { requireSignedIn, signedInUserId } from "../auth/middleware.ts";
import { accountRoleCan, roleCan } from "../auth/roles.ts";
import {
  errorBody,
  gate,
  type App,
  type AppDeps,
  type AppEnv,
  type Principal,
} from "../context.ts";
import { accountRoleOf } from "../workspaces.ts";
import { authErrorResponse } from "./workspaces.ts";

type Member = Extract<Principal, { kind: "member" }>;

/**
 * Managers make and manage every Workspace key; anyone else manages (sees, rotates, revokes) only
 * their own developer keys, such as one made while they were a Manager (docs/adr/0023).
 */
function mayManage(member: Member, key: Pick<ApiKey, "kind" | "memberId">): boolean {
  return (
    roleCan(member.role, "manageKeys") ||
    (key.kind === "developer" && key.memberId === member.memberId)
  );
}

function asMember(c: Context<AppEnv>): Member | undefined {
  const principal = c.get("principal");
  return principal.kind === "member" ? principal : undefined;
}

/**
 * Keys (docs/adr/0055). Creating, rotating and revoking take a signed-in person.
 *
 * - A Workspace's keys: a Manager makes them and manages every key; anyone else manages their
 *   own developer keys (which carry only their role). Only its person rotates a developer key.
 * - An Account's keys: its Owners and Admins make Account keys, and see, rotate and revoke every
 *   key in the Account, its Workspaces' included. Anyone else is told there's no such Account.
 */
export function registerKeyRoutes(app: App, { db }: AppDeps, auth: Auth): void {
  app.on(["POST", "DELETE"], ["/v1/keys", "/v1/keys/*"], requireSignedIn());

  async function findManageable(c: Context<AppEnv>, keyId: string) {
    const member = asMember(c);
    const keys = await auth.listKeys({ workspaceId: c.get("workspaceId") });
    const key = keys.find((k) => k.keyId === keyId);
    if (!member || !key) return { error: c.json(errorBody("not_found", "No such key"), 404) };
    if (!mayManage(member, key)) {
      return { error: c.json(errorBody("forbidden", "Your role can't manage this key"), 403) };
    }
    return { member, key };
  }

  app.openapi(createApiKey, async (c) => {
    const { kind, mode, name } = c.req.valid("json");
    const member = asMember(c);
    // Only Managers make a Workspace's keys, their own developer keys included (spec #50).
    if (!member || !roleCan(member.role, "manageKeys")) {
      return c.json(errorBody("forbidden", "Only Managers make keys"), 403);
    }
    try {
      const owner =
        kind === "developer" ? { memberId: member.memberId, userId: member.userId } : undefined;
      const created = await auth.createKey({
        place: { workspaceId: member.workspaceId },
        kind,
        mode,
        name,
        owner,
      });
      return c.json(created, 201);
    } catch (error) {
      return authErrorResponse(c, error);
    }
  });

  app.openapi(listApiKeys, async (c) => {
    const principal = c.get("principal");
    const keys = await auth.listKeys({ workspaceId: c.get("workspaceId") });
    const visible =
      principal.kind === "member" && roleCan(principal.role, "manageKeys")
        ? keys
        : keys.filter((key) => principal.kind === "member" && mayManage(principal, key));
    return c.json({ keys: visible }, 200);
  });

  app.openapi(revokeApiKey, async (c) => {
    const found = await findManageable(c, c.req.valid("param").keyId);
    if (found.error) return found.error;
    await auth.revokeKey({ workspaceId: found.member.workspaceId }, found.key.keyId);
    return c.body(null, 204);
  });

  app.openapi(rotateApiKey, async (c) => {
    const found = await findManageable(c, c.req.valid("param").keyId);
    if (found.error) return found.error;
    try {
      const replacement = await auth.rotateKey(
        { workspaceId: found.member.workspaceId },
        found.key.keyId,
        found.member.userId,
      );
      if (!replacement) return c.json(errorBody("not_found", "No such key"), 404);
      return c.json(replacement, 201);
    } catch (error) {
      return authErrorResponse(c, error);
    }
  });

  // An Account's keys. requireSignedIn() covers /v1/accounts/* (routes/accounts.ts).
  const manageAccountKeys = createMiddleware<AppEnv>(async (c, next) => {
    const accountId = c.req.param("accountId") ?? "";
    const role = isUuid(accountId)
      ? (await accountRoleOf(db, accountId, signedInUserId(c)))?.role
      : undefined;
    if (!role) return c.json(errorBody("not_found", "No such Account"), 404);
    if (!accountRoleCan(role, "manageKeys")) {
      return c.json(errorBody("forbidden", "Your Account role can't manage its keys"), 403);
    }
    return next();
  });
  for (const route of [listAccountKeys, createAccountKey, revokeAccountKey, rotateAccountKey]) {
    gate(app, route, manageAccountKeys);
  }

  app.openapi(listAccountKeys, async (c) => {
    const { accountId } = c.req.valid("param");
    return c.json({ keys: await auth.listKeys({ accountId }) }, 200);
  });

  app.openapi(createAccountKey, async (c) => {
    const { accountId } = c.req.valid("param");
    const { kind, mode, name } = c.req.valid("json");
    const userId = signedInUserId(c);
    // A developer key belongs to its maker, through their Account membership (docs/adr/0048).
    const membership = await accountRoleOf(db, accountId, userId);
    if (!membership) return c.json(errorBody("not_found", "No such Account"), 404);
    const owner =
      kind === "developer" ? { memberId: membership.accountMemberId, userId } : undefined;
    try {
      return c.json(await auth.createKey({ place: { accountId }, kind, mode, name, owner }), 201);
    } catch (error) {
      return authErrorResponse(c, error);
    }
  });

  async function inAccount(accountId: string, keyId: string) {
    const keys = await auth.listKeys({ accountId });
    return keys.find((key) => key.keyId === keyId);
  }

  app.openapi(revokeAccountKey, async (c) => {
    const { accountId, keyId } = c.req.valid("param");
    if (!(await inAccount(accountId, keyId))) {
      return c.json(errorBody("not_found", "No such key in this Account"), 404);
    }
    await auth.revokeKey({ accountId }, keyId);
    return c.body(null, 204);
  });

  app.openapi(rotateAccountKey, async (c) => {
    const { accountId, keyId } = c.req.valid("param");
    try {
      const replacement = (await inAccount(accountId, keyId))
        ? await auth.rotateKey({ accountId }, keyId, signedInUserId(c))
        : undefined;
      if (!replacement) return c.json(errorBody("not_found", "No such key in this Account"), 404);
      return c.json(replacement, 201);
    } catch (error) {
      return authErrorResponse(c, error);
    }
  });
}
