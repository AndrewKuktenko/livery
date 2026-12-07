import { z } from "@hono/zod-openapi";

/**
 * Where the editor reports its errors (Sentry) and its product events (PostHog), and as which
 * environment (docs/adr/0112). Staging and production run one image, so the API puts this into
 * the editor's index.html when it serves it (apps/api/src/editor.ts), as JSON in a
 * `<script type="application/json">` with this ID, and the editor reads it on start
 * (apps/editor/src/telemetry.ts). Without it (development, tests, self-hosting) the editor
 * loads neither SDK. Only public keys go here: a browser DSN and a PostHog project token are
 * meant to be seen.
 */
export const EDITOR_TELEMETRY_ELEMENT_ID = "livery-telemetry";

export const EditorTelemetry = z.object({
  /** "production" or "staging": tags every error, and every event (one PostHog project). */
  environment: z.string().min(1),
  /** The image's release, as the server reports it. */
  release: z.string().min(1).optional(),
  /** The editor's own Sentry project's DSN. */
  sentryDsn: z.url().optional(),
  posthog: z.object({ key: z.string().min(1), host: z.url() }).optional(),
});
export type EditorTelemetry = z.infer<typeof EditorTelemetry>;
