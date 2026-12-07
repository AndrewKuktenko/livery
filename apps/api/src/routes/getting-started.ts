import { dismissGettingStarted, getGettingStarted } from "@livery/contract";
import { and, eq, inArray, like, lt } from "drizzle-orm";
import { requireSignedIn } from "../auth/middleware.ts";
import { gate, type App, type AppDeps, type Principal } from "../context.ts";
import { withWorkspace, type WorkspaceTx } from "../db/client.ts";
import { auditEvents, gettingStartedDismissals } from "../db/schema.ts";

/**
 * Getting started on Emails, the signed-in person's own in this Workspace: dismissed once, it
 * stays gone on every device, and "Create your first email" ticks for what they did themselves,
 * not for emails someone made before they joined.
 */
export function registerGettingStartedRoutes(app: App, { db }: AppDeps): void {
  gate(app, getGettingStarted, requireSignedIn());
  gate(app, dismissGettingStarted, requireSignedIn());

  app.openapi(getGettingStarted, async (c) => {
    const { workspaceId, memberId, userId } = member(c.get("principal"));
    return c.json(
      await withWorkspace(db, workspaceId, (tx) => readOne(tx, workspaceId, memberId, userId)),
      200,
    );
  });

  app.openapi(dismissGettingStarted, async (c) => {
    const { workspaceId, memberId, userId } = member(c.get("principal"));
    const answer = await withWorkspace(db, workspaceId, async (tx) => {
      await tx
        .insert(gettingStartedDismissals)
        .values({ workspaceId, userId })
        .onConflictDoNothing();
      return readOne(tx, workspaceId, memberId, userId);
    });
    return c.json(answer, 200);
  });
}

/** The signed-in Member the request is from (requireSignedIn lets only people through). */
function member(principal: Principal): { workspaceId: string; memberId: string; userId: string } {
  if (principal.kind !== "member") throw new Error("Getting started is a Member's, in a Workspace");
  return principal;
}

async function readOne(tx: WorkspaceTx, workspaceId: string, memberId: string, userId: string) {
  const [dismissed] = await tx
    .select({ userId: gettingStartedDismissals.userId })
    .from(gettingStartedDismissals)
    .where(
      and(
        eq(gettingStartedDismissals.workspaceId, workspaceId),
        eq(gettingStartedDismissals.userId, userId),
      ),
    );
  // An email of theirs: any write of theirs to the Workspace's emails that went through.
  const [edited] = await tx
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.workspaceId, workspaceId),
        eq(auditEvents.memberId, memberId),
        inArray(auditEvents.method, ["POST", "PUT", "PATCH"]),
        like(auditEvents.path, "/v1/templates/%"),
        lt(auditEvents.status, 300),
      ),
    )
    .limit(1);
  return { dismissed: dismissed !== undefined, editedAnEmail: edited !== undefined };
}
