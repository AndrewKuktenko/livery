/**
 * The alert event shape and limits as plain types and constants, with no imports, so the SDK
 * can post alerts without depending on Zod. alerts.ts builds its Zod schemas from these limits
 * and checks at compile time that `AlertEvent` describes exactly this type. The SDK imports it
 * as `@livery/contract/alert-types` (docs/adr/0018-published-packages-vendor-workspace-code.md).
 */

/** What an SDK reports when a render failed. Never payload or recipient data. */
export interface AlertEvent {
  /** The Template key the app asked for, as given (it may not exist). */
  template: string;
  /** The Version that was loaded, or null when there was no usable bundle. */
  version: number | null;
  /** The error's class name, such as `RenderLimitError` or `MissingEntryError`. */
  errorClass: string;
  /** How many times this happened since the SDK's last post. */
  count: number;
}

/** The longest `template` an alert may carry. */
export const ALERT_ID_MAX_LENGTH = 128;
/** What `errorClass` must look like: an identifier of at most 64 characters. */
export const ALERT_ERROR_CLASS = /^[A-Za-z_$][\w$]{0,63}$/;
/** The most events one `POST /v1/alerts` may carry. */
export const ALERT_BATCH_MAX_EVENTS = 500;
