import {
  deleteAccount,
  getAccountPlan,
  getHeardFrom,
  isUuid,
  listAccountInvitations,
  listAccountPeople,
  listAccounts,
  listAccountWorkspaces,
  removeAccountPerson,
  renameAccount,
  setAccountRole,
  setHeardFrom,
} from "@livery/contract";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { Auth } from "../auth/better-auth.ts";
import {
  requireSignedIn,
  requireSignedInOrAccountKey,
  signedInUserId,
} from "../auth/middleware.ts";
import { accountRoleCan, type AccountPermission } from "../auth/roles.ts";
import { errorBody, type App, type AppDeps, type AppEnv } from "../context.ts";
import type { Database } from "../db/client.ts";
import { accountPlan } from "../plans.ts";
import { sendStoredFilesRemoval } from "../stored-files.ts";
import { editorLimitReached } from "./workspaces.ts";
import {
  accountRoleOf,
  readHeardFrom,
  writeHeardFrom,
  deleteAccount as removeAccount,
  removeAccountPerson as removePerson,
  renameAccount as writeAccountName,
  setAccountRole as writeAccountRole,
} from "../workspaces.ts";

/**
 * The caller's role in the path's Account; undefined unless they have one. An Account developer
 * key reaches only its own Account.
 */
async function callerRole(db: Database, c: Context<AppEnv>, accountId: string) {
  if (!isUuid(accountId)) return undefined;
  const principal = c.get("principal");
  if (principal.kind === "account_key" && principal.accountId !== accountId.toLowerCase()) {
    return undefined;
  }
  return (await accountRoleOf(db, accountId, signedInUserId(c)))?.role;
}

/**
 * Lets through only the path's Account's Owners and Admins whose role has `permission`: 404 for
 * anyone else, so an Account's ID doesn't confirm it exists, and 403 for a role without it.
 */
export function requireAccount(db: Database, permission: AccountPermission) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const role = await callerRole(db, c, c.req.param("accountId") ?? "");
    if (!role) return c.json(errorBody("not_found", "No such Account"), 404);
    if (!accountRoleCan(role, permission)) {
      return c.json(errorBody("forbidden", "Your Account role can't do this"), 403);
    }
    return next();
  });
}

/**
 * The Account area's routes (docs/adr/0048): a signed-in person's Accounts, and for each Account
 * its Workspaces and people. Only its Owners and Admins reach an Account; anyone else is told
 * there's no such Account, so its ID doesn't confirm it exists.
 */
export function registerAccountRoutes(app: App, { db, sending, jobs }: AppDeps, auth: Auth): void {
  const now = sending.now ?? (() => new Date());
  app.use("/v1/accounts", requireSignedIn());
  // An Account developer key reaches only the few routes the middleware resolves it on.
  app.use("/v1/accounts/*", requireSignedInOrAccountKey());
  app.on("GET", "/v1/accounts/:accountId/*", requireAccount(db, "readAccount"));
  app.on("GET", "/v1/accounts/:accountId/plan", requireAccount(db, "readPlan"));
  app.on(
    "DELETE",
    "/v1/accounts/:accountId",
    requireSignedIn(),
    requireAccount(db, "deleteAccount"),
  );

  app.openapi(listAccounts, async (c) => {
    return c.json({ accounts: await auth.listAccounts(signedInUserId(c)) }, 200);
  });

  app.openapi(listAccountWorkspaces, async (c) => {
    const { accountId } = c.req.valid("param");
    return c.json({ workspaces: await auth.listAccountWorkspaces(accountId) }, 200);
  });

  app.openapi(listAccountPeople, async (c) => {
    const { accountId } = c.req.valid("param");
    return c.json({ people: await auth.listAccountPeople(accountId) }, 200);
  });

  app.openapi(listAccountInvitations, async (c) => {
    const { accountId } = c.req.valid("param");
    return c.json({ invitations: await auth.listAccountInvitations(accountId) }, 200);
  });

  // Owners only, signed in, with the Account's name typed as a confirmation (docs/adr/0075).
  // Its audit log goes with it, so the API's own log keeps who deleted which Account.
  app.openapi(deleteAccount, async (c) => {
    const { accountId } = c.req.valid("param");
    const { name } = c.req.valid("json");
    const userId = signedInUserId(c);
    const [account] = (await auth.listAccounts(userId)).filter((a) => a.accountId === accountId);
    if (!account || name.trim() !== account.name.trim()) {
      return c.json(
        errorBody("invalid_request", "Type the account's name exactly to delete it"),
        400,
      );
    }
    const { workspaceIds } = await removeAccount(db, account.accountId, sending.identities);
    console.log(
      JSON.stringify({ accountDeleted: { accountId: account.accountId, byUserId: userId } }),
    );
    // Its published files and uploaded images go next, in the worker (docs/adr/0120). If the job
    // can't be queued the Account is deleted all the same, and the log says whose files are left.
    const owners = [account.accountId, ...workspaceIds];
    try {
      await sendStoredFilesRemoval(jobs, owners);
    } catch (error) {
      console.error(JSON.stringify({ storedFilesLeft: { owners, error: String(error) } }));
    }
    return c.body(null, 204);
  });

  app.on(
    "PATCH",
    "/v1/accounts/:accountId",
    requireSignedIn(),
    requireAccount(db, "renameAccount"),
  );
  app.openapi(renameAccount, async (c) => {
    const { accountId } = c.req.valid("param");
    const { name } = c.req.valid("json");
    await writeAccountName(db, accountId.toLowerCase(), name);
    const [account] = (await auth.listAccounts(signedInUserId(c))).filter(
      (a) => a.accountId === accountId.toLowerCase(),
    );
    return c.json(account!, 200);
  });

  // Asked once on Emails, of the Account's Owners only: whoever signed up, and anyone they made
  // an Owner. Not in the audit log; it changes nothing anyone works with.
  app.on(
    ["GET", "PUT"],
    "/v1/accounts/:accountId/heard-from",
    requireSignedIn(),
    requireAccount(db, "answerHeardFrom"),
  );
  app.openapi(getHeardFrom, async (c) => {
    const { accountId } = c.req.valid("param");
    return c.json(await readHeardFrom(db, accountId.toLowerCase()), 200);
  });
  app.openapi(setHeardFrom, async (c) => {
    const { accountId } = c.req.valid("param");
    const { source, detail } = c.req.valid("json");
    return c.json(await writeHeardFrom(db, accountId.toLowerCase(), source, detail), 200);
  });

  app.openapi(getAccountPlan, async (c) => {
    const { accountId } = c.req.valid("param");
    return c.json(await accountPlan(db, auth, accountId, now()), 200);
  });

  app.openapi(setAccountRole, async (c) => {
    const { accountId, userId } = c.req.valid("param");
    const { accountRole } = c.req.valid("json");
    const mine = await callerRole(db, c, accountId);
    if (!mine) return c.json(errorBody("not_found", "No such Account"), 404);
    const people = await auth.listAccountPeople(accountId);
    const person = people.find((p) => p.userId === userId);
    if (!person)
      return c.json(errorBody("not_found", "There's no such person in this account."), 404);
    // Owners are made and unmade by Owners; Admins by Owners and Admins.
    const needs = [accountRole, person.accountRole].includes("owner")
      ? "manageOwners"
      : "manageAdmins";
    if (!accountRoleCan(mine, needs)) {
      return c.json(
        errorBody(
          "forbidden",
          needs === "manageOwners"
            ? "Only the account's owners can make someone an owner, or stop them being one."
            : "Your role in the account can't change other people's roles.",
        ),
        403,
      );
    }
    // An Account role edits in every Workspace: someone who doesn't edit yet takes a place.
    if (accountRole !== null) {
      const full = await editorLimitReached(db, auth, accountId, { userId });
      if (full) return c.json(errorBody(full.code, full.message), 409);
    }
    if ((await writeAccountRole(db, accountId, userId, accountRole)) === "last_owner") {
      return c.json(
        errorBody("last_owner", "The account needs an owner: make someone else its owner first."),
        409,
      );
    }
    const updated = (await auth.listAccountPeople(accountId)).find((p) => p.userId === userId);
    return c.json(updated ?? { ...person, accountRole }, 200);
  });

  // Out of the Account altogether, all at once: every Workspace of it they're a Member of, their
  // Account role, and the invitations they sent or were sent. Their sign-in, and whatever they
  // have in other Accounts, stays.
  app.openapi(removeAccountPerson, async (c) => {
    const { accountId, userId } = c.req.valid("param");
    const mine = await callerRole(db, c, accountId);
    if (!mine) return c.json(errorBody("not_found", "No such Account"), 404);
    const person = (await auth.listAccountPeople(accountId)).find((p) => p.userId === userId);
    if (!person)
      return c.json(errorBody("not_found", "There's no such person in this account."), 404);
    const needs = person.accountRole === "owner" ? "manageOwners" : "manageAdmins";
    if (!accountRoleCan(mine, needs)) {
      return c.json(
        errorBody(
          "forbidden",
          needs === "manageOwners"
            ? "Only the account's owners can remove an owner."
            : "Your role in the account can't remove people.",
        ),
        403,
      );
    }
    if (userId === signedInUserId(c)) {
      return c.json(errorBody("yourself", "You can't remove yourself from the account."), 409);
    }
    if ((await removePerson(db, accountId, person)) === "last_owner") {
      return c.json(
        errorBody("last_owner", "The account needs an owner: make someone else its owner first."),
        409,
      );
    }
    return c.body(null, 204);
  });
}
