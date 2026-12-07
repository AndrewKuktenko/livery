/**
 * Error reports (Sentry) and product events (PostHog) from the editor (docs/adr/0112).
 *
 * The API writes where to send them into the page it serves (`EditorTelemetry`, from its
 * environment); without that (development, the e2e suite, self-hosting) `startTelemetry` loads
 * neither SDK and every call here does nothing. Each SDK is its own chunk, fetched only when set.
 *
 * Livery holds residents' data, so what leaves is kept to the bone: errors without request data or
 * clicks (telemetry/sentry.ts), and only the named events below, whose properties are counts and
 * fixed words, never an email's content, a field's example, a recipient or a Brand value. A
 * person is their opaque ID alone, the same in both, so an error can be matched to their events.
 */
import { EDITOR_TELEMETRY_ELEMENT_ID, EditorTelemetry, type ThemeField } from "@livery/contract";
import type { PostHogReporter } from "./telemetry/posthog.ts";
import type { SentryReporter } from "./telemetry/sentry.ts";

type NoProperties = Record<string, never>;

/** Every event the editor sends, and the only properties each can carry. */
export interface TelemetryEvents {
  /** This browser's person changed to a signed-in one: a sign-in, sign-up or emailed link. */
  "signed in": NoProperties;
  "email created": NoProperties;
  /** `changes`: how many changes went live. */
  "email published": { changes: number };
  /** An Editor asked a Manager to publish. */
  "publish requested": NoProperties;
  "test sent": NoProperties;
  /** A field went into a text, a subject or a property from the field menu. */
  "field inserted": NoProperties;
  /** A body design was stored: a Workspace's email or an Account's common email. */
  "design saved": { email: "workspace" | "common" };
  /** A Brand field was set or cleared: which one, never its value. */
  "theme changed": { scope: "workspace" | "account"; field: ThemeField };
}

interface Reporters {
  sentry?: SentryReporter;
  posthog?: PostHogReporter;
}

let reporters: Promise<Reporters> = Promise.resolve({});
/** The signed-in person's ID, once known. */
let person: string | undefined;

/** The telemetry settings the API put in this page, if any. */
export function readTelemetry(page: Document = document): EditorTelemetry | undefined {
  const text = page.getElementById(EDITOR_TELEMETRY_ELEMENT_ID)?.textContent;
  if (!text) return undefined;
  try {
    const parsed = EditorTelemetry.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Someone who asked their browser not to be tracked (Do Not Track or Global Privacy Control). */
function asksNotToBeTracked(): boolean {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  return nav.doNotTrack === "1" || nav.globalPrivacyControl === true;
}

/**
 * Removes what PostHog kept in this browser before it stopped keeping anything
 * (docs/adr/0121): its `ph_…` entries, a made-up ID among them. Nothing reads them now.
 */
function forgetStoredIds(): void {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("ph_")) localStorage.removeItem(key);
    }
  } catch {
    // A browser that refuses storage has nothing kept there.
  }
}

/** Loads the SDKs this page's settings name, if any. Called once, before the app renders. */
export function startTelemetry(): void {
  const config = readTelemetry();
  if (!config) return;
  const { sentryDsn, posthog } = config;
  if (posthog) forgetStoredIds();
  reporters = Promise.all([
    sentryDsn
      ? import("./telemetry/sentry.ts").then((sdk) => sdk.startSentry(sentryDsn, config))
      : undefined,
    posthog && !asksNotToBeTracked()
      ? import("./telemetry/posthog.ts").then((sdk) => sdk.startPostHog(posthog, config))
      : undefined,
  ])
    .then(([sentryReporter, posthogReporter]) => ({
      sentry: sentryReporter,
      posthog: posthogReporter,
    }))
    // A blocker that stops a chunk or a vendor stops only the reporting, never the editor.
    .catch(() => ({}));
}

/** Sends a product event, with only the properties its type allows. */
export function track<E extends keyof TelemetryEvents>(
  event: E,
  ...[properties]: TelemetryEvents[E] extends NoProperties ? [] : [TelemetryEvents[E]]
): void {
  void reporters.then((r) => r.posthog?.capture(event, properties ?? {}));
}

/** Reports an error the editor caught itself (a page that failed to draw). */
export function reportError(error: unknown): void {
  void reporters.then((r) => r.sentry?.captureException(error));
}

/** Whether this page has been open with nobody signed in: a person seen after that signed in here. */
let sawNobody = false;

/** A session this young, met as a page opens, began with the sign-in that led here. */
const JUST_BEGAN_MS = 60_000;

/**
 * Whether a page that opens signed in was opened by signing in: an emailed link, Google or
 * GitHub land here with a session a moment old. A page loaded again is not, however young its
 * session.
 */
function arrivedSigningIn(sessionBegan: string | undefined): boolean {
  if (!sessionBegan) return false;
  const [navigation] = performance.getEntriesByType("navigation");
  if (navigation && (navigation as PerformanceNavigationTiming).type !== "navigate") return false;
  return Math.abs(Date.now() - Date.parse(sessionBegan)) < JUST_BEGAN_MS;
}

/**
 * Who is signed in, by their opaque ID only, or null for nobody: Sentry's `user.id` and PostHog's
 * distinct ID. Following the session (main.tsx) calls it on every session read, with when the
 * session began.
 *
 * PostHog keeps nothing in the browser (docs/adr/0121), so every page load names the person
 * anew, and "signed in" can't be read from a stored ID that changed. It is sent when someone
 * appears on a page that was open with nobody signed in, or when the page opens on a session
 * that has just begun.
 */
export function setPerson(id: string | null, sessionBegan?: string): void {
  if (id === null) sawNobody = true;
  if ((id ?? undefined) === person) return;
  const was = person;
  person = id ?? undefined;
  const signedIn = id !== null && (sawNobody || arrivedSigningIn(sessionBegan));
  void reporters.then((r) => {
    if (id) {
      r.sentry?.setPerson(id);
      r.posthog?.identify(id);
      if (signedIn) r.posthog?.capture("signed in", {});
    } else if (was) {
      r.sentry?.setPerson(null);
      r.posthog?.forget();
    }
  });
}
