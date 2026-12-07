/**
 * The single source of API truth: every Zod schema and route definition.
 * The API implements these routes, and the CLI, SDK and editor derive their types from them.
 * To add an endpoint: define it here with `createRoute`, add it to `API_ROUTES` (routes.ts), then
 * implement it in apps/api/src/routes and register it in apps/api/src/app.ts.
 */
export * from "./accounts.ts";
export * from "./heard-from.ts";
export * from "./account-fields.ts";
export * from "./account-theme.ts";
export * from "./alerts.ts";
export * from "./api-key.ts";
export * from "./assistants.ts";
export * from "./audit.ts";
export * from "./body-design.ts";
export * from "./common-templates.ts";
export * from "./bundle.ts";
export * from "./editor-telemetry.ts";
export * from "./errors.ts";
export * from "./getting-started.ts";
export * from "./resolved-value.ts";
export * from "./image.ts";
export * from "./keys.ts";
export * from "./layout.ts";
export * from "./members.ts";
export * from "./email-confirmation.ts";
export * from "./email-details.ts";
export * from "./notifications.ts";
export * from "./phone.ts";
export * from "./plan.ts";
export * from "./preview.ts";
export * from "./publish.ts";
export * from "./publish-selection.ts";
export * from "./publish-requests.ts";
export * from "./render-api.ts";
export * from "./routes.ts";
export * from "./saved-section.ts";
export * from "./sending.ts";
export * from "./sending-domain.ts";
export * from "./settings.ts";
export * from "./shared-slot.ts";
export * from "./locale.ts";
export * from "./slot.ts";
export * from "./starter.ts";
export * from "./starting-design.ts";
export * from "./template.ts";
export * from "./test-sends.ts";
export * from "./text-content.ts";
export * from "./theme.ts";
export * from "./signing.ts";
export * from "./sign-in-options.ts";
export * from "./uuid.ts";
export * from "./version.ts";
export * from "./workspace-details.ts";
