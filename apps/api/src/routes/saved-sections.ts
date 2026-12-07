import {
  createAccountSection,
  createSavedSection,
  deleteAccountSection,
  deleteSavedSection,
  getSavedSection,
  listAccountSections,
  listSavedSections,
  updateAccountSection,
  updateSavedSection,
} from "@livery/contract";
import {
  AccountSectionError,
  createAccountSection as createAccountSection_,
  deleteAccountSection as deleteAccountSection_,
  listAccountSections as listAccountSections_,
  updateAccountSection as updateAccountSection_,
} from "../account-sections.ts";
import { recordChange } from "../audit.ts";
import { requireSignedIn } from "../auth/middleware.ts";
import { errorBody, gate, type App, type AppDeps } from "../context.ts";
import { withAccount, withWorkspace } from "../db/client.ts";
import { requireAccount } from "./accounts.ts";
import {
  createSection,
  deleteSection,
  listSections,
  readSection,
  SectionError,
  updateSection,
} from "../saved-sections.ts";

/**
 * Saved sections (docs/adr/0066). Every member reads them; Editors and Managers save, change and
 * delete them, as with any draft. They go live through a publish, like the rest.
 */
export function registerSavedSectionRoutes(app: App, { db }: AppDeps): void {
  app.openapi(listSavedSections, async (c) => {
    const workspaceId = c.get("workspaceId");
    const sections = await withWorkspace(db, workspaceId, (tx) => listSections(tx, workspaceId));
    return c.json({ sections }, 200);
  });

  app.openapi(createSavedSection, async (c) => {
    const workspaceId = c.get("workspaceId");
    try {
      const section = await withWorkspace(db, workspaceId, (tx) =>
        createSection(tx, workspaceId, c.req.valid("json")),
      );
      return c.json(section, 201);
    } catch (error) {
      if (!(error instanceof SectionError) || error.status !== 409) throw error;
      return c.json(errorBody(error.code, error.message), 409);
    }
  });

  app.openapi(getSavedSection, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { id } = c.req.valid("param");
    try {
      return c.json(
        await withWorkspace(db, workspaceId, (tx) => readSection(tx, workspaceId, id)),
        200,
      );
    } catch (error) {
      if (!(error instanceof SectionError) || error.status !== 404) throw error;
      return c.json(errorBody(error.code, error.message), 404);
    }
  });

  app.openapi(updateSavedSection, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { id } = c.req.valid("param");
    try {
      const { section, before, after } = await withWorkspace(db, workspaceId, (tx) =>
        updateSection(tx, workspaceId, id, c.req.valid("json")),
      );
      recordChange(c, before, after);
      return c.json(section, 200);
    } catch (error) {
      if (!(error instanceof SectionError) || error.status !== 404) throw error;
      return c.json(errorBody(error.code, error.message), 404);
    }
  });

  app.openapi(deleteSavedSection, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { id } = c.req.valid("param");
    try {
      const before = await withWorkspace(db, workspaceId, (tx) =>
        deleteSection(tx, workspaceId, id),
      );
      recordChange(c, before, null);
      return c.body(null, 204);
    } catch (error) {
      if (!(error instanceof SectionError) || error.status !== 404) throw error;
      return c.json(errorBody(error.code, error.message), 404);
    }
  });
}

/** An Account section write's refusal, or the error thrown again. */
function refused(error: unknown): AccountSectionError {
  if (!(error instanceof AccountSectionError)) throw error;
  return error;
}

/**
 * An Account's Saved sections (docs/adr/0079): its Owners and Admins, who make its common emails,
 * read and write them; anyone else is told there's no such Account. Changing one is signed in.
 */
export function registerAccountSectionRoutes(app: App, { db }: AppDeps): void {
  for (const path of ["/v1/accounts/:accountId/sections", "/v1/accounts/:accountId/sections/*"]) {
    app.use(path, requireAccount(db, "manageCommonTemplates"));
  }
  for (const route of [createAccountSection, updateAccountSection, deleteAccountSection]) {
    gate(app, route, requireSignedIn());
  }

  app.openapi(listAccountSections, async (c) => {
    const { accountId } = c.req.valid("param");
    const sections = await withAccount(db, accountId, (tx) => listAccountSections_(tx, accountId));
    return c.json({ sections }, 200);
  });

  app.openapi(createAccountSection, async (c) => {
    const { accountId } = c.req.valid("param");
    try {
      const section = await withAccount(db, accountId, (tx) =>
        createAccountSection_(tx, accountId, c.req.valid("json")),
      );
      return c.json(section, 201);
    } catch (error) {
      const why = refused(error);
      return c.json(errorBody(why.code, why.message), why.status === 409 ? 409 : 404);
    }
  });

  app.openapi(updateAccountSection, async (c) => {
    const { accountId, id } = c.req.valid("param");
    try {
      const section = await withAccount(db, accountId, (tx) =>
        updateAccountSection_(tx, accountId, id, c.req.valid("json")),
      );
      return c.json(section, 200);
    } catch (error) {
      const why = refused(error);
      return c.json(errorBody(why.code, why.message), 404);
    }
  });

  app.openapi(deleteAccountSection, async (c) => {
    const { accountId, id } = c.req.valid("param");
    try {
      await withAccount(db, accountId, (tx) => deleteAccountSection_(tx, accountId, id));
      return c.body(null, 204);
    } catch (error) {
      const why = refused(error);
      return c.json(errorBody(why.code, why.message), 404);
    }
  });
}
