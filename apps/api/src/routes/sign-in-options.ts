import { getSignInOptions } from "@livery/contract";
import type { Auth } from "../auth/better-auth.ts";
import type { App } from "../context.ts";

/**
 * Which sign-in providers are on (docs/adr/0115), for the sign-in and sign-up pages, signed out.
 * The same image runs staging and production, so the editor asks rather than being built with it.
 */
export function registerSignInOptionRoutes(app: App, auth: Auth): void {
  app.openapi(getSignInOptions, (c) => c.json({ providers: auth.signInProviders() }, 200));
}
