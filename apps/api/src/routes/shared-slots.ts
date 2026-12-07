/** The Shared Slot routes (docs/adr/0044), drafted like a Template's Slots. */
import { clearSharedSlot, getSharedSlots, setSharedSlot } from "@livery/contract";
import { recordChange } from "../audit.ts";
import type { App, AppDeps } from "../context.ts";
import { withWorkspace } from "../db/client.ts";
import { sharedSlotOverrides } from "../db/schema.ts";
import { atSharedSlot, readSharedSlots, SHARED_SLOT_ROW_KEY } from "../shared-slots.ts";

export function registerSharedSlotRoutes(app: App, { db }: AppDeps): void {
  app.openapi(setSharedSlot, async (c) => {
    const workspaceId = c.get("workspaceId");
    const ref = c.req.valid("param");
    const { value } = c.req.valid("json");
    await withWorkspace(db, workspaceId, async (tx) => {
      const [previous] = await tx
        .select({ value: sharedSlotOverrides.value })
        .from(sharedSlotOverrides)
        .where(atSharedSlot(workspaceId, ref));
      recordChange(c, previous?.value, value);
      await tx
        .insert(sharedSlotOverrides)
        .values({ workspaceId, ...ref, value })
        .onConflictDoUpdate({ target: SHARED_SLOT_ROW_KEY, set: { value } });
    });
    return c.json({ ...ref, value, state: "draft" as const }, 200);
  });

  app.openapi(clearSharedSlot, async (c) => {
    const workspaceId = c.get("workspaceId");
    const ref = c.req.valid("param");
    await withWorkspace(db, workspaceId, async (tx) => {
      const [removed] = await tx
        .delete(sharedSlotOverrides)
        .where(atSharedSlot(workspaceId, ref))
        .returning({ value: sharedSlotOverrides.value });
      recordChange(c, removed?.value, null);
    });
    return c.body(null, 204);
  });

  app.openapi(getSharedSlots, async (c) => {
    const workspaceId = c.get("workspaceId");
    const locales = await withWorkspace(db, workspaceId, (tx) => readSharedSlots(tx, workspaceId));
    return c.json({ locales }, 200);
  });
}
