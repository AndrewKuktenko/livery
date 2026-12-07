/**
 * Sentry settings for the API and the worker. Requests to Livery carry preview payloads
 * (recipient data), session cookies and API keys, and Sentry v11 collects request bodies,
 * cookies, headers, query strings, user IPs and stack-frame variables by default. Everything
 * here turns that off, and `scrubEvent` strips whatever an integration attaches anyway.
 * test/sentry.test.ts proves it end to end. Never loosen these to debug an incident.
 *
 * Loaded before the app by instrument.ts (`node --import ./src/instrument.ts src/main.ts`).
 */
import type { ErrorEvent, NodeOptions } from "@sentry/node";

/** No request data of any kind: only the error, its stack and the route. */
export const DATA_COLLECTION: NonNullable<NodeOptions["dataCollection"]> = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
};

/** Undefined when SENTRY_DSN is unset: Sentry stays off (local runs, tests). */
export function sentryOptions(env: Record<string, string | undefined>): NodeOptions | undefined {
  if (!env.SENTRY_DSN) return undefined;
  return {
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT ?? "production",
    release: env.SENTRY_RELEASE ?? env.FLY_IMAGE_REF,
    // Spans off unless asked for; they go through the same data collection rules.
    tracesSampleRate: Number(env.SENTRY_TRACES_SAMPLE_RATE ?? 0),
    dataCollection: DATA_COLLECTION,
    beforeSend: scrubEvent,
    beforeSendSpan: scrubSpan,
  };
}

/** Removes request data from an error event, whatever put it there. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    event.request = { method: event.request.method, url: stripQuery(event.request.url) };
  }
  delete event.user;
  return event;
}

const SPAN_ATTRIBUTE_DENYLIST = /^(http\.(request|response)\.(header|body)|user\.|client\.address)/;

/** Drops any header, body or user attribute an integration put on a span. */
export function scrubSpan<T extends { attributes?: Record<string, unknown> }>(span: T): T {
  if (span.attributes) {
    for (const name of Object.keys(span.attributes)) {
      if (SPAN_ATTRIBUTE_DENYLIST.test(name) && name !== "http.request.body.size") {
        delete span.attributes[name];
      }
    }
  }
  return span;
}

function stripQuery(url: string | undefined): string | undefined {
  return url?.split("?")[0];
}
