import { getNotificationSettings, updateNotificationSettings } from "@livery/contract";
import { requireSignedIn, signedInUserId } from "../auth/middleware.ts";
import type { App } from "../context.ts";
import type { Notifications } from "../notifications.ts";

/**
 * "You" → Notifications (docs/adr/0065). Person routes: the settings are the signed-in person's,
 * in every Workspace of theirs, and no key changes them.
 */
export function registerNotificationRoutes(app: App, notifier: Notifications): void {
  app.use("/v1/notification-settings", requireSignedIn());

  app.openapi(getNotificationSettings, async (c) =>
    c.json(await notifier.settingsOf(signedInUserId(c)), 200),
  );

  app.openapi(updateNotificationSettings, async (c) =>
    c.json(await notifier.updateSettings(signedInUserId(c), c.req.valid("json")), 200),
  );
}
