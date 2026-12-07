import { listAlerts, postAlerts } from "@livery/contract";
import { and, desc, eq, max, sql } from "drizzle-orm";
import type { App, AppDeps } from "../context.ts";
import { withWorkspace } from "../db/client.ts";
import { alertEvents } from "../db/schema.ts";

/**
 * SDKs post batched render-failure events here; operators read them summed. The contract's
 * strict schema refuses any field beyond the alert fields, so no payload is stored.
 */
export function registerAlertRoutes(app: App, { db }: AppDeps): void {
  app.openapi(postAlerts, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { events } = c.req.valid("json");
    await withWorkspace(db, workspaceId, (tx) =>
      tx.insert(alertEvents).values(
        events.map((event) => ({
          workspaceId,
          templateKey: event.template,
          version: event.version,
          errorClass: event.errorClass,
          count: event.count,
        })),
      ),
    );
    return c.body(null, 202);
  });

  app.openapi(listAlerts, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { template } = c.req.valid("query");
    const lastSeenAt = max(alertEvents.receivedAt);
    const rows = await withWorkspace(db, workspaceId, (tx) =>
      tx
        .select({
          template: alertEvents.templateKey,
          version: alertEvents.version,
          errorClass: alertEvents.errorClass,
          // bigint: three batches of the largest allowed count already pass 2^31.
          count: sql`cast(sum(${alertEvents.count}) as bigint)`.mapWith(Number),
          lastSeenAt,
        })
        .from(alertEvents)
        .where(
          and(
            eq(alertEvents.workspaceId, workspaceId),
            template === undefined ? undefined : eq(alertEvents.templateKey, template),
          ),
        )
        .groupBy(alertEvents.templateKey, alertEvents.version, alertEvents.errorClass)
        .orderBy(desc(lastSeenAt)),
    );
    const alerts = rows.map((row) => ({
      ...row,
      lastSeenAt: (row.lastSeenAt ?? new Date(0)).toISOString(),
    }));
    return c.json({ alerts }, 200);
  });
}
