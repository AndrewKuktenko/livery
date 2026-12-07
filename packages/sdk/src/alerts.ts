import {
  ALERT_BATCH_MAX_EVENTS,
  ALERT_ERROR_CLASS,
  ALERT_ID_MAX_LENGTH,
  type AlertEvent,
} from "@livery/contract/alert-types";

/** One alert as the API's `AlertEvent` has it, before counting. Never carries payload data. */
export type Alert = Omit<AlertEvent, "count">;

export interface AlertBatcher {
  /** Counts an alert; the batch is posted in the background a few seconds later. */
  record(alert: Alert): void;
  /** Posts whatever is pending now, and stops. */
  close(): void;
}

/** How long alerts gather before one post. */
const BATCH_WINDOW_MS = 10_000;

/** The class name an alert reports for an error: its `name`, if it looks like one. */
export function errorClass(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  return ALERT_ERROR_CLASS.test(name) ? name : "Error";
}

/**
 * Batches alerts and hands each batch to `post`. A failed post is dropped: alerts are a
 * best-effort signal, and retrying would pile up while Livery is down.
 */
export function batchAlerts(post: (events: AlertEvent[]) => Promise<unknown>): AlertBatcher {
  const pending = new Map<string, AlertEvent>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  function flush(): void {
    timer = undefined;
    if (pending.size === 0) return;
    const events = [...pending.values()];
    pending.clear();
    post(events).catch(() => {});
  }

  return {
    record(alert) {
      if (closed) return;
      // Longer values are cut rather than failing the whole post.
      const event = {
        ...alert,
        template: alert.template.slice(0, ALERT_ID_MAX_LENGTH),
      };
      const key = JSON.stringify([event.template, event.version, event.errorClass]);
      const existing = pending.get(key);
      if (existing) existing.count++;
      // Further distinct alerts past the API's per-post limit wait for the next batch.
      else if (pending.size < ALERT_BATCH_MAX_EVENTS) pending.set(key, { ...event, count: 1 });
      if (!timer) {
        timer = setTimeout(flush, BATCH_WINDOW_MS);
        // Alerts alone must not keep the host process alive.
        timer.unref?.();
      }
    },
    close() {
      closed = true;
      clearTimeout(timer);
      flush();
    },
  };
}

/** For snapshot mode: there is no API to post to. */
export const noAlerts: AlertBatcher = { record() {}, close() {} };
