/**
 * The editor's Sentry (docs/adr/0112), loaded only when the page names a DSN (telemetry.ts).
 * Like the server's (apps/api/src/sentry.ts): no request data of any kind, no Session Replay, no
 * tracing. Clicks and console lines are dropped, since their text can be anything on screen, and
 * every address loses its query and fragment. A person is their opaque ID, nothing more.
 * e2e/telemetry.spec.ts reads what would be sent. Never loosen these to debug an incident.
 */
import {
  captureException,
  init,
  setUser,
  type Breadcrumb,
  type BrowserOptions,
  type ErrorEvent,
} from "@sentry/browser";
import type { EditorTelemetry } from "@livery/contract";
import { withoutQuery } from "./urls.ts";

export interface SentryReporter {
  captureException: (error: unknown) => void;
  setPerson: (id: string | null) => void;
}

/** No request data, and no user data Sentry would find by itself. */
const DATA_COLLECTION: NonNullable<BrowserOptions["dataCollection"]> = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  stackFrameVariables: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
};

export function startSentry(dsn: string, config: EditorTelemetry): SentryReporter {
  init({
    dsn,
    environment: config.environment,
    release: config.release,
    dataCollection: DATA_COLLECTION,
    // Errors only: no spans, and no Replay (neither integration is added).
    tracesSampleRate: 0,
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSend: scrubEvent,
  });
  return {
    captureException: (error) => void captureException(error),
    setPerson: (id) => setUser(id ? { id } : null),
  };
}

/** Breadcrumbs that only say where the editor went and what it asked for, never what it showed. */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  const { category = "" } = breadcrumb;
  if (category === "console" || category.startsWith("ui.")) return null;
  const data = breadcrumb.data ?? {};
  const kept: Record<string, unknown> = {};
  for (const key of ["method", "status_code"] as const) {
    if (key in data) kept[key] = data[key];
  }
  for (const key of ["url", "from", "to"] as const) {
    if (typeof data[key] === "string") kept[key] = withoutQuery(data[key]);
  }
  return {
    ...breadcrumb,
    message: category === "navigation" ? undefined : breadcrumb.message,
    data: kept,
  };
}

/** Removes request data and anything about the person but their ID, whatever put it there. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) event.request = { url: withoutQuery(event.request.url) };
  event.user = event.user?.id === undefined ? undefined : { id: event.user.id };
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.flatMap((crumb) => scrubBreadcrumb(crumb) ?? []);
  }
  return event;
}
