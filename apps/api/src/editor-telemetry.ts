/**
 * Where the editor reports its errors and product events (docs/adr/0112), read from the
 * environment once at start and written into every index.html the API serves (editor.ts).
 *
 *   LIVERY_EDITOR_SENTRY_DSN  the editor's own Sentry project (never SENTRY_DSN, the server's)
 *   LIVERY_POSTHOG_KEY        the PostHog project token
 *   LIVERY_POSTHOG_HOST       PostHog's API host, https://us.i.posthog.com by default
 *   SENTRY_ENVIRONMENT        "production" or "staging", as the server reports (default production)
 *   SENTRY_RELEASE, FLY_IMAGE_REF  the release, as the server reports it
 *
 * Neither key set: undefined, and the page is served as built, so the editor loads neither SDK.
 * Only these values are ever read: nothing else in the environment can reach a page.
 */
import { EDITOR_TELEMETRY_ELEMENT_ID, EditorTelemetry } from "@livery/contract";
import type { Env } from "./startup.ts";

const POSTHOG_US = "https://us.i.posthog.com";

export function editorTelemetryFromEnv(env: Env): EditorTelemetry | undefined {
  const sentryDsn = env.LIVERY_EDITOR_SENTRY_DSN || undefined;
  const posthogKey = env.LIVERY_POSTHOG_KEY || undefined;
  if (!sentryDsn && !posthogKey) return undefined;
  const release = env.SENTRY_RELEASE || env.FLY_IMAGE_REF || undefined;
  const posthogHost = env.LIVERY_POSTHOG_HOST || POSTHOG_US;
  for (const [name, value] of [
    ["LIVERY_EDITOR_SENTRY_DSN", sentryDsn],
    ["LIVERY_POSTHOG_HOST", posthogKey ? posthogHost : undefined],
  ] as const) {
    if (value !== undefined && !URL.canParse(value)) {
      throw new Error(`${name} must be an https:// address (${value})`);
    }
  }
  return EditorTelemetry.parse({
    environment: env.SENTRY_ENVIRONMENT || "production",
    ...(release ? { release } : {}),
    ...(sentryDsn ? { sentryDsn } : {}),
    ...(posthogKey ? { posthog: { key: posthogKey, host: posthogHost } } : {}),
  });
}

/**
 * `html` with `telemetry` in a JSON script the editor reads on start. Every `<` is escaped, so no
 * value can close the script and become markup.
 */
export function withEditorTelemetry(html: string, telemetry: EditorTelemetry): string {
  const json = JSON.stringify(EditorTelemetry.parse(telemetry)).replaceAll("<", "\\u003c");
  const script = `<script type="application/json" id="${EDITOR_TELEMETRY_ELEMENT_ID}">${json}</script>`;
  const at = html.indexOf("</head>");
  return at === -1 ? `${html}${script}\n` : `${html.slice(0, at)}${script}\n${html.slice(at)}`;
}
