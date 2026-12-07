/**
 * liverymail: render Livery emails inside your own process.
 * Recipient data passed to `render()` never leaves this process.
 */
export { createLivery } from "./livery.ts";
export type {
  LiveOptions,
  Livery,
  LiveryOptions,
  RenderedEmail,
  SnapshotOptions,
} from "./livery.ts";
export { BundleRejectedError, LIVERY_PUBLIC_KEYS } from "./verify.ts";
export { NoBundleError } from "./errors.ts";
export type { LiveryErrorEvent } from "./errors.ts";
export { defineTemplate, isTemplateDefinition } from "./template.ts";
export type {
  RenderInput,
  RenderInputFor,
  StandardResult,
  StandardSchema,
  TemplateDefinition,
  TemplateInput,
  TemplateKey,
  TemplatePayloads,
} from "./template.ts";
export type {
  SendAdapter,
  OutgoingEmail,
  DeliveryReceipt,
  SendInput,
  SendInputFor,
  SendResult,
} from "./send.ts";
export type { EmailAddress } from "@livery/render";
export { MissingEntryError, RenderLimitError } from "@livery/render";
