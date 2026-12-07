import { OpenAPIHono } from "@hono/zod-openapi";
import { captureException } from "@sentry/node";
import type { Context } from "hono";
import { compress } from "hono/compress";
import { AUTH_BASE_PATH, createAuth, MCP_PATH } from "./auth/better-auth.ts";
import { authenticate, recordWrites, requirePermission } from "./auth/middleware.ts";
import { publish, rollbackVersion } from "@livery/contract";
import { API_VERSION, errorBody, gate, type App, type AppDeps, type AppEnv } from "./context.ts";
import { serveEditor } from "./editor.ts";
import { MCP_METADATA_PATH, mcpOnlyAt, registerRemoteMcp } from "./remote-mcp.ts";
import { registerAccountFieldRoutes } from "./routes/account-fields.ts";
import { registerAccountRoutes } from "./routes/accounts.ts";
import { registerAccountThemeRoutes } from "./routes/account-theme.ts";
import { registerAlertRoutes } from "./routes/alerts.ts";
import { registerAssistantRoutes } from "./routes/assistants.ts";
import { registerAuditRoutes } from "./routes/audit.ts";
import { registerBodyDesignRoutes } from "./routes/body-design.ts";
import { registerBundleRoutes } from "./routes/bundle.ts";
import {
  registerCommonTemplateRoutes,
  registerCommonTestSendRoute,
} from "./routes/common-templates.ts";
import { registerImageRoutes } from "./routes/images.ts";
import { registerKeyRoutes } from "./routes/keys.ts";
import { registerLayoutRoutes } from "./routes/layout.ts";
import { registerPreviewRoutes } from "./routes/preview.ts";
import { registerPublishRoutes } from "./routes/publish.ts";
import { registerPublishRequestRoutes } from "./routes/publish-requests.ts";
import { registerSendingRoutes } from "./routes/sending.ts";
import { registerSendingDomainRoutes } from "./routes/sending-domain.ts";
import { registerSettingsRoutes } from "./routes/settings.ts";
import { registerGettingStartedRoutes } from "./routes/getting-started.ts";
import { registerDetailRoutes } from "./routes/details.ts";
import {
  registerAccountSectionRoutes,
  registerSavedSectionRoutes,
} from "./routes/saved-sections.ts";
import { registerSharedSlotRoutes } from "./routes/shared-slots.ts";
import { registerSlotRoutes } from "./routes/slots.ts";
import { registerStarterRoutes } from "./routes/starters.ts";
import { registerTemplateRoutes } from "./routes/templates.ts";
import { registerTestSendRoutes } from "./routes/test-sends.ts";
import { registerThemeRoutes } from "./routes/theme.ts";
import { registerVersionRoutes } from "./routes/versions.ts";
import { registerWorkspaceRoutes } from "./routes/workspaces.ts";
import { createNotificationEvents } from "./notification-events.ts";
import { createNotifications } from "./notifications.ts";
import { registerNotificationRoutes } from "./routes/notifications.ts";
import { registerEmailConfirmationRoutes } from "./routes/email-confirmation.ts";
import { registerSignInOptionRoutes } from "./routes/sign-in-options.ts";
import { createSending } from "./sending.ts";
import { createTestSends } from "./test-sends.ts";

/**
 * Paths answered byte for byte, never compressed: Better Auth's and the MCP server's own
 * responses (the MCP server's can be a stream), the OAuth discovery documents, and the bundle,
 * whose ETag the SDK sends back to be matched exactly (compressing would mark it weak).
 */
const AS_SENT = [AUTH_BASE_PATH, MCP_PATH, "/.well-known", "/v1/bundle"];

/**
 * Builds the API. Tests call `app.request()` on it directly; main.ts serves it.
 * To add a route: define it in @livery/contract, implement it in src/routes, register it here.
 *
 * Every /v1 route is authenticated. By default any member may read and write drafts, and SDK
 * keys reach only the bundle and `POST /v1/alerts`; a route that needs more adds
 * `requirePermission(...)` below.
 */
export function createApp(deps: AppDeps): App {
  const app: App = new OpenAPIHono<AppEnv>({
    // Contract validation failures become the standard error body.
    defaultHook: (result, c: Context) => {
      if (!result.success) {
        return c.json(
          errorBody("invalid_request", result.error.issues[0]?.message ?? "Invalid"),
          400,
        );
      }
      return undefined;
    },
  });

  // Text answers (JSON, and the editor's pages, scripts and styles) go gzipped to a client that
  // accepts it. Fonts, images and event streams go as they are, and so does all of `AS_SENT`.
  const gzipped = compress();
  app.use("*", (c, next) => {
    const { path } = c.req;
    const asSent = AS_SENT.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
    return asSent ? next() : gzipped(c, next);
  });

  const auth = createAuth(deps.db, deps.auth);
  // Notification emails (docs/adr/0065): what the routes tell people once they've done it.
  const notifier = createNotifications(deps.db, deps.auth.mailer, deps.notifications);
  const events = createNotificationEvents({
    db: deps.db,
    auth,
    notifier,
    editorUrl: deps.auth.editorUrl ?? deps.auth.baseUrl,
  });
  app.on(["GET", "POST", "OPTIONS"], `${AUTH_BASE_PATH}/*`, (c) => auth.handle(c.req.raw));
  // The MCP server and its resource metadata answer only on the base URL's host (docs/adr/0114).
  for (const path of [MCP_PATH, MCP_METADATA_PATH]) app.use(path, mcpOnlyAt(deps.auth.baseUrl));
  // OAuth discovery for MCP assistants (RFC 8414, RFC 9728), at the origin's root.
  app.on(["GET", "HEAD", "OPTIONS"], "/.well-known/*", (c) => auth.handle(c.req.raw));

  app.use("/v1/*", authenticate(deps.db, auth));
  app.use("/v1/*", recordWrites(deps.db));
  gate(app, publish, requirePermission("publish"));
  gate(app, rollbackVersion, requirePermission("rollback"));

  registerWorkspaceRoutes(app, deps, auth);
  registerAccountRoutes(app, deps, auth);
  registerAccountThemeRoutes(app, deps);
  registerKeyRoutes(app, deps, auth);
  registerAssistantRoutes(app, auth);
  registerNotificationRoutes(app, notifier);
  registerEmailConfirmationRoutes(app, auth);
  registerSignInOptionRoutes(app, auth);
  registerAuditRoutes(app, deps, auth);
  registerTemplateRoutes(app, deps);
  registerStarterRoutes(app, deps);
  registerCommonTemplateRoutes(app, deps, events);
  registerThemeRoutes(app, deps);
  registerImageRoutes(app, deps);
  registerLayoutRoutes(app, deps);
  registerSlotRoutes(app, deps);
  registerSharedSlotRoutes(app, deps);
  registerBodyDesignRoutes(app, deps);
  registerPreviewRoutes(app, deps);
  registerPublishRoutes(app, deps, events);
  registerBundleRoutes(app, deps);
  registerVersionRoutes(app, deps);
  registerAlertRoutes(app, deps);
  registerSettingsRoutes(app, deps);
  registerGettingStartedRoutes(app, deps);
  registerDetailRoutes(app, deps);
  registerAccountFieldRoutes(app, deps);
  registerSavedSectionRoutes(app, deps);
  registerAccountSectionRoutes(app, deps);
  registerPublishRequestRoutes(app, deps, events);
  const testSends = createTestSends(deps.db, deps.testSends, {
    mailer: deps.auth.mailer,
    baseUrl: deps.auth.baseUrl,
    images: deps.images,
  });
  registerTestSendRoutes(app, testSends, auth);
  registerCommonTestSendRoute(app, deps, testSends, auth);
  const sending = createSending(deps.db, deps.bundles, deps.sending, {
    mailer: deps.auth.mailer,
    ownersOf: async (accountId) =>
      (await auth.listAccountOwners(accountId)).map((person) => person.email),
    nearAllowance: (near) => events.planUsage(near),
  });
  registerSendingRoutes(app, deps.db, auth, sending);
  registerSendingDomainRoutes(app, deps.db, sending);

  // The remote MCP server, behind assistants' access tokens (docs/adr/0033, 0036).
  registerRemoteMcp(app, deps, auth);

  // Fly's health check (fly.toml). Liveness only: a database blip shouldn't restart machines.
  app.get("/healthz", (c) => c.json({ ok: true }));
  app.openAPIRegistry.registerComponent("securitySchemes", "bearer", {
    type: "http",
    scheme: "bearer",
    description:
      "A Livery API key, `lv_<live|test>_<send|developer>_<workspace or account id>_<secret>`: a developer key, which can do what its person's Role allows, or a send key, which only sends (POST /v1/send), reads the published bundle and posts alerts. Keys made before v3 (lv_cli_…, lv_sdk_…) are Workspace live keys. An Account key names the Workspace with ?workspace= (an ID or slug), the livery-workspace header, or POST /v1/send's workspace field. Everyone who edits creates their own developer keys in the dashboard; Managers create a Workspace's send keys, and an Account's Owners and Admins its Account keys. The dashboard itself signs in with a session cookie instead.",
  });
  app.doc31("/openapi.json", {
    openapi: "3.1.0",
    info: { title: "Livery API", version: API_VERSION },
    security: [{ bearer: [] }],
  });
  // Last, so every API route above answers first.
  if (deps.editorDir) serveEditor(app, deps.editorDir, deps.editorTelemetry);
  app.notFound((c) => c.json(errorBody("not_found", "No such route"), 404));
  app.onError(handleAppError);
  return app;
}

/**
 * Logs and reports the error, never the request: bodies can hold preview payloads and keys.
 * Sentry (when SENTRY_DSN is set, see sentry.ts) is configured to drop request data too.
 */
export function handleAppError(error: Error, c: Context): Response {
  console.error(error);
  captureException(error);
  return c.json(errorBody("internal", "Internal error"), 500);
}
