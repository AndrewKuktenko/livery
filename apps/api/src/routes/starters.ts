import { inboxPreview } from "@livery/compile";
import { deleteStarter, isUuid, listStarters, previewStarter, saveStarter } from "@livery/contract";
import { and, eq } from "drizzle-orm";
import { errorBody, type App, type AppDeps } from "../context.ts";
import { withWorkspace } from "../db/client.ts";
import { saveAccountStarter } from "../common-templates.ts";
import { accounts, starters, workspaces } from "../db/schema.ts";
import { PreviewError, previewStarterContent } from "../preview.ts";
import { findStarter, listStarters as readStarters, starterContentOf } from "../starters.ts";

/**
 * The New email gallery's Starters (spec #50): anyone in the Workspace sees them; saving and
 * removing one is a draft write (Editors and Managers), as the default policy has it.
 */
export function registerStarterRoutes(app: App, { db, images }: AppDeps): void {
  app.openapi(listStarters, async (c) => {
    const workspaceId = c.get("workspaceId");
    const list = await withWorkspace(db, workspaceId, (tx) => readStarters(tx, workspaceId));
    return c.json({ starters: list }, 200);
  });

  app.openapi(previewStarter, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { id } = c.req.valid("param");
    const found = await withWorkspace(db, workspaceId, (tx) => findStarter(tx, workspaceId, id));
    if (!found) return c.json(errorBody("not_found", `No Starter "${id}"`), 404);
    try {
      const { subject, html } = await previewStarterContent(
        { db, images },
        workspaceId,
        found.content,
      );
      const email = { subject, html };
      return c.json({ ...email, inbox: inboxPreview(email.subject, email.html) }, 200);
    } catch (error) {
      if (!(error instanceof PreviewError)) throw error;
      return c.json(errorBody(error.code, error.message), 422);
    }
  });

  app.openapi(saveStarter, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { name, template, forAllWorkspaces } = c.req.valid("json");
    const principal = c.get("principal");
    // A common template is the Account's: its Owners and Admins save one (docs/adr/0060).
    if (forAllWorkspaces && !(principal.kind === "member" && principal.accountRole)) {
      return c.json(
        errorBody(
          "forbidden",
          "Only the Account's Owners and Admins save templates for all workspaces",
        ),
        403,
      );
    }
    let account: string | undefined;
    const saved = await withWorkspace(db, workspaceId, async (tx) => {
      const content = await starterContentOf(tx, workspaceId, template);
      if (typeof content === "string") return content;
      if (forAllWorkspaces) {
        const [workspace] = await tx
          .select({ accountId: workspaces.accountId, account: accounts.name })
          .from(workspaces)
          .innerJoin(accounts, eq(accounts.id, workspaces.accountId))
          .where(eq(workspaces.id, workspaceId));
        account = workspace!.account;
        return saveAccountStarter(tx, workspace!.accountId, name, content);
      }
      const [row] = await tx
        .insert(starters)
        .values({ workspaceId, name, content })
        .returning({ id: starters.id });
      return row!.id;
    });
    if (saved === "template") {
      return c.json(errorBody("not_found", `No Template "${template}"`), 404);
    }
    if (saved === "design") {
      const message = `"${template}" has no design of its own to save yet: change something in it first`;
      return c.json(errorBody("no_design", message), 409);
    }
    return c.json(
      {
        id: saved,
        name,
        description: "",
        saved: true,
        ...(account === undefined ? {} : { account }),
      },
      201,
    );
  });

  app.openapi(deleteStarter, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { id } = c.req.valid("param");
    const removed = isUuid(id)
      ? await withWorkspace(db, workspaceId, (tx) =>
          tx
            .delete(starters)
            .where(and(eq(starters.workspaceId, workspaceId), eq(starters.id, id)))
            .returning({ id: starters.id }),
        )
      : [];
    if (removed.length === 0) {
      return c.json(errorBody("not_found", `No saved Starter "${id}"`), 404);
    }
    return c.body(null, 204);
  });
}
