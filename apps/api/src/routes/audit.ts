import { listAccountAuditEvents, listAuditEvents } from "@livery/contract";
import { listAccountAudit } from "../account-audit.ts";
import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { requirePermission } from "../auth/middleware.ts";
import type { Auth } from "../auth/better-auth.ts";
import type { App, AppDeps } from "../context.ts";
import { withWorkspace } from "../db/client.ts";
import { auditEvents } from "../db/schema.ts";
import { auditSummaries } from "../audit-summary.ts";

export function registerAuditRoutes(app: App, { db }: AppDeps, auth: Auth): void {
  app.use("/v1/audit", requirePermission("readAudit"));

  // Its Owners and Admins: routes/accounts.ts gates every GET under /v1/accounts/{id}/.
  app.openapi(listAccountAuditEvents, async (c) => {
    const { accountId } = c.req.valid("param");
    const { limit } = c.req.valid("query");
    return c.json({ events: await listAccountAudit(db, auth, accountId, limit) }, 200);
  });

  app.openapi(listAuditEvents, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { limit, by } = c.req.valid("query");
    const { rows, summaries } = await withWorkspace(db, workspaceId, async (tx) => {
      const listed = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.workspaceId, workspaceId),
            by === "agent" ? isNotNull(auditEvents.keyId) : undefined,
            by === "person"
              ? and(isNull(auditEvents.keyId), isNotNull(auditEvents.memberId))
              : undefined,
          ),
        )
        .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
        .limit(limit);
      const sentences = await auditSummaries(
        tx,
        workspaceId,
        listed.map((row) => ({ ...row, at: row.createdAt })),
      );
      return { rows: listed, summaries: sentences };
    });
    return c.json(
      {
        events: rows.map((row, index) => ({
          eventId: row.id,
          at: row.createdAt.toISOString(),
          memberId: row.memberId,
          keyId: row.keyId,
          assistantName: row.assistantName,
          method: row.method,
          path: row.path,
          status: row.status,
          body: row.body,
          change: row.change,
          summary: summaries[index]!,
        })),
      },
      200,
    );
  });
}
