/**
 * The editor's PostHog (docs/adr/0112), loaded only when the page names a project token and the
 * browser doesn't ask not to be tracked (telemetry.ts).
 *
 * Only the events telemetry.ts names, and page views: no autocapture, heatmaps, rage or dead
 * clicks, no exceptions (Sentry has those), no session recording, surveys, tours, flags or
 * experiments, and the build that never loads PostHog's scripts. Text and inputs are masked in
 * case any of that is ever switched on. Persons are made only when identified, by their opaque
 * ID. Every address loses its query and fragment. Staging and production share one project, so
 * every event carries `environment`. e2e/telemetry.spec.ts reads what would be sent.
 */
import { posthog, type CaptureResult } from "posthog-js/no-external";
import type { EditorTelemetry } from "@livery/contract";
import { withoutQuery } from "./urls.ts";

type Properties = Record<string, unknown>;

export interface PostHogReporter {
  capture: (event: string, properties: Properties) => void;
  /** Names this page's events as `id`'s, until the page goes or `forget()`. */
  identify: (id: string) => void;
  /** Forgets the person on sign-out: the next events are anonymous again. */
  forget: () => void;
}

export function startPostHog(
  { key, host }: NonNullable<EditorTelemetry["posthog"]>,
  config: EditorTelemetry,
): PostHogReporter {
  posthog.init(key, {
    api_host: host,
    person_profiles: "identified_only",
    // Nothing is written to the device, no cookie and no storage (docs/adr/0121): the ID it
    // makes up lives as long as the page, and a signed-in person is named again on each load.
    persistence: "memory",
    respect_dnt: true,
    autocapture: false,
    capture_pageview: "history_change",
    rageclick: false,
    capture_dead_clicks: false,
    capture_heatmaps: false,
    enable_heatmaps: false,
    capture_exceptions: false,
    capture_performance: false,
    disable_session_recording: true,
    session_recording: { maskAllInputs: true, maskTextSelector: "*" },
    disable_surveys: true,
    disable_product_tours: true,
    disable_conversations: true,
    disable_web_experiments: true,
    disable_external_dependency_loading: true,
    advanced_disable_flags: true,
    mask_all_text: true,
    mask_all_element_attributes: true,
    mask_personal_data_properties: true,
    save_referrer: false,
    before_send: scrubCapture,
  });
  posthog.register({ environment: config.environment });
  return {
    capture: (event, properties) => void posthog.capture(event, properties),
    identify: (id) => {
      if (posthog.get_distinct_id() !== id) posthog.identify(id);
    },
    forget: () => {
      posthog.reset();
      posthog.register({ environment: config.environment });
    },
  };
}

/** Properties autocapture would add; it's off, and these never leave if it's ever on. */
const ELEMENT_PROPERTIES = ["$el_text", "$elements", "$elements_chain", "$element_selectors"];

/** Every address in an event without its query or fragment, and no element's text. */
export function scrubCapture(capture: CaptureResult | null): CaptureResult | null {
  if (!capture) return null;
  for (const properties of [capture.properties, capture.$set, capture.$set_once]) {
    if (!properties) continue;
    for (const name of ELEMENT_PROPERTIES) delete properties[name];
    for (const [name, value] of Object.entries(properties)) {
      if (typeof value === "string" && /^https?:\/\//.test(value)) {
        properties[name] = withoutQuery(value);
      }
    }
  }
  return capture;
}
