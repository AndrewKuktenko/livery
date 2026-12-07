import {
  createAccountField,
  deleteAccountField,
  isUuid,
  listAccountFields,
  updateAccountField,
  workspaceAccountFields,
} from "@livery/contract";
import { eq } from "drizzle-orm";
import { createMiddleware } from "hono/factory";
import {
  AccountFieldError,
  addAccountField,
  changeAccountField,
  FieldInUseError,
  readAccountFields,
  removeAccountField,
  workspaceAccountFields as readWorkspaceAccountFields,
} from "../account-fields.ts";
import { errorBody, type App, type AppDeps, type AppEnv } from "../context.ts";
import { withAccount, withWorkspace, type Database } from "../db/client.ts";
import { workspaces } from "../db/schema.ts";
import { requireAccount } from "./accounts.ts";

/**
 * Lets the Account's Owners and Admins, signed in, and its developer key write its fields. A
 * Member of one of its Workspaces, who knows the Account, is refused (403); anyone else is told
 * there's no such Account.
 */
function requireFieldWriter(db: Database) {
  const account = requireAccount(db, "manageFields");
  return createMiddleware<AppEnv>(async (c, next) => {
    const principal = c.get("principal");
    const accountId = (c.req.param("accountId") ?? "").toLowerCase();
    if (principal.kind === "member" && !principal.accountRole && isUuid(accountId)) {
      const [row] = await withWorkspace(db, principal.workspaceId, (tx) =>
        tx
          .select({ accountId: workspaces.accountId })
          .from(workspaces)
          .where(eq(workspaces.id, principal.workspaceId)),
      );
      if (row?.accountId === accountId) {
        return c.json(
          errorBody("forbidden", "Only the account's owners and admins change its fields"),
          403,
        );
      }
    }
    return account(c, next);
  });
}

/**
 * The Account's fields: its Owners and Admins, or its developer key, list, add, change and
 * remove them at `/v1/accounts/{accountId}/fields` (reads go through the Account area's own
 * gate); any Member reads their Workspace's Account's at `/v1/account-fields`.
 */
export function registerAccountFieldRoutes(app: App, { db }: AppDeps): void {
  const writer = requireFieldWriter(db);
  app.on("POST", "/v1/accounts/:accountId/fields", writer);
  app.on(["PATCH", "DELETE"], "/v1/accounts/:accountId/fields/:key", writer);

  app.openapi(listAccountFields, async (c) => {
    const accountId = c.req.valid("param").accountId.toLowerCase();
    const fields = await withAccount(db, accountId, (tx) => readAccountFields(tx, accountId));
    return c.json({ fields }, 200);
  });

  app.openapi(createAccountField, async (c) => {
    const accountId = c.req.valid("param").accountId.toLowerCase();
    try {
      return c.json(await addAccountField(db, accountId, c.req.valid("json")), 201);
    } catch (error) {
      if (error instanceof FieldInUseError) return c.json(inUse(error), 409);
      if (!(error instanceof AccountFieldError)) throw error;
      const body = errorBody(error.code, error.message);
      return error.status === 409 ? c.json(body, 409) : c.json(body, 400);
    }
  });

  app.openapi(updateAccountField, async (c) => {
    const { key } = c.req.valid("param");
    const accountId = c.req.valid("param").accountId.toLowerCase();
    try {
      return c.json(await changeAccountField(db, accountId, key, c.req.valid("json")), 200);
    } catch (error) {
      if (error instanceof FieldInUseError) return c.json(inUse(error), 409);
      if (!(error instanceof AccountFieldError)) throw error;
      const body = errorBody(error.code, error.message);
      return error.status === 404 ? c.json(body, 404) : c.json(body, 400);
    }
  });

  app.openapi(deleteAccountField, async (c) => {
    const { key } = c.req.valid("param");
    const accountId = c.req.valid("param").accountId.toLowerCase();
    try {
      await removeAccountField(db, accountId, key);
      return c.body(null, 204);
    } catch (error) {
      if (error instanceof FieldInUseError) return c.json(inUse(error), 409);
      if (!(error instanceof AccountFieldError)) throw error;
      return c.json(errorBody(error.code, error.message), 404);
    }
  });

  app.openapi(workspaceAccountFields, async (c) => {
    return c.json(await readWorkspaceAccountFields(db, c.get("workspaceId")), 200);
  });
}

function inUse(error: FieldInUseError) {
  return { error: { code: error.code, message: error.message, uses: error.uses } };
}
