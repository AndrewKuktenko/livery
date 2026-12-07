import {
  createDetailField,
  deleteDetailField,
  getWorkspaceDetails,
  isUuid,
  listDetailFields,
  updateWorkspaceDetails,
} from "@livery/contract";
import { requirePermission, requireSignedIn, signedInUserId } from "../auth/middleware.ts";
import { errorBody, gate, type App, type AppDeps } from "../context.ts";
import { withWorkspace } from "../db/client.ts";
import {
  addDetailField,
  DetailError,
  listDetailFields as listAccountDetailFields,
  readDetails,
  removeDetailField,
  TooManyFieldsError,
  writeDetails,
} from "../workspace-details.ts";
import { accountRoleOf } from "../workspaces.ts";

/**
 * Workspace details (docs/adr/0056). Any member reads them; a signed-in Manager changes them,
 * as with the Workspace's other settings. The fields an Account adds are its Owners' and
 * Admins' to add and remove; anyone else is told there's no such Account.
 */
export function registerDetailRoutes(app: App, { db }: AppDeps): void {
  gate(app, updateWorkspaceDetails, requireSignedIn(), requirePermission("manageSettings"));

  app.openapi(getWorkspaceDetails, async (c) => {
    const workspaceId = c.get("workspaceId");
    return c.json(await withWorkspace(db, workspaceId, (tx) => readDetails(tx, workspaceId)), 200);
  });

  app.openapi(updateWorkspaceDetails, async (c) => {
    const { values } = c.req.valid("json");
    try {
      return c.json(await writeDetails(db, c.get("workspaceId"), values), 200);
    } catch (error) {
      if (!(error instanceof DetailError)) throw error;
      return c.json(errorBody(error.code, error.message), 400);
    }
  });

  /** Whether the signed-in caller is an Owner or Admin of the path's Account. */
  async function managesAccount(accountId: string, userId: string): Promise<boolean> {
    return isUuid(accountId) && (await accountRoleOf(db, accountId, userId)) !== undefined;
  }

  app.openapi(listDetailFields, async (c) => {
    const { accountId } = c.req.valid("param");
    if (!(await managesAccount(accountId, signedInUserId(c)))) {
      return c.json(errorBody("not_found", "No such Account"), 404);
    }
    return c.json({ fields: await listAccountDetailFields(db, accountId) }, 200);
  });

  app.openapi(createDetailField, async (c) => {
    const { accountId } = c.req.valid("param");
    if (!(await managesAccount(accountId, signedInUserId(c)))) {
      return c.json(errorBody("not_found", "No such Account"), 404);
    }
    try {
      return c.json(await addDetailField(db, accountId, c.req.valid("json")), 201);
    } catch (error) {
      if (!(error instanceof TooManyFieldsError)) throw error;
      return c.json(errorBody(error.code, error.message), 409);
    }
  });

  app.openapi(deleteDetailField, async (c) => {
    const { accountId, key } = c.req.valid("param");
    if (!(await managesAccount(accountId, signedInUserId(c)))) {
      return c.json(errorBody("not_found", "No such Account"), 404);
    }
    if (!(await removeDetailField(db, accountId, key))) {
      return c.json(errorBody("not_found", "The Account has no field by that key"), 404);
    }
    return c.body(null, 204);
  });
}
