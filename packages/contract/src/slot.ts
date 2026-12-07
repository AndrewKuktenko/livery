import { createRoute, z } from "@hono/zod-openapi";
import { ELEMENT_SLOT_NAME } from "./body-design.ts";
import { ErrorBody } from "./errors.ts";
import { isReservedName, RESERVED_NAME_MESSAGE } from "./names.ts";
import { ResolvedValue } from "./resolved-value.ts";
import { TemplateKey } from "./template.ts";

/**
 * A Slot's name within its Template. Two names are special: `subject` becomes the subject line,
 * and the default Layout places `body` with `{{ slot.body }}`. An Element Slot, the text of one
 * Element of a Body design, is named `{elementId}.{prop}`, such as `el_a1b2c3.text`.
 */
export const SlotName = z
  .string()
  .regex(
    new RegExp(`^[a-z][a-zA-Z0-9_]{0,63}$|${ELEMENT_SLOT_NAME.source}`),
    "Use a Slot name like body, or an Element Slot like el_a1b2c3.text",
  )
  .refine((name) => !isReservedName(name), RESERVED_NAME_MESSAGE)
  .openapi({ example: "body" });

/**
 * A BCP 47 tag in canonical case: a language, then optionally a script and a region of two
 * letters or three digits, such as `fr`, `en-US`, `zh-Hant`, `es-419` or `sr-Latn-RS`. Canonical
 * case only, so one locale is stored one way and matches the chains render builds.
 */
export const Locale = z
  .string()
  .regex(
    /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|\d{3}))?$/,
    "Use a locale such as fr, en-US, zh-Hant or es-419",
  )
  .openapi({ example: "en-US" });

/**
 * A Slot draft. Drafts may be long while an operator works on them; publish enforces the real
 * size cap and the Liquid allowlist (`@livery/render`), so this bound only protects storage.
 */
export const SlotDraftValue = z
  .object({ value: z.string().max(100_000) })
  .openapi("SlotDraftValue");

/**
 * What a write stored but a caller should know (docs/adr/0098). `text_not_editable`: a Text's
 * content holds what the editor can't show (a size, a font, a table, a Liquid tag); it's sent as
 * written, but a person who edits the Text in the editor loses that.
 */
export const SlotWarning = z
  .object({ code: z.literal("text_not_editable"), message: z.string() })
  .openapi("SlotWarning");
export type SlotWarning = z.infer<typeof SlotWarning>;

export const setSlot = createRoute({
  method: "put",
  path: "/v1/templates/{key}/slots/{slot}/{locale}",
  summary: "Set a Slot's value in Liquid (draft until the next publish)",
  request: {
    params: z.object({ key: TemplateKey, slot: SlotName, locale: Locale }),
    body: { required: true, content: { "application/json": { schema: SlotDraftValue } } },
  },
  responses: {
    200: {
      description: "The stored draft value.",
      content: {
        "application/json": {
          schema: SlotDraftValue.extend({
            template: TemplateKey,
            slot: SlotName,
            locale: Locale,
            state: z.literal("draft"),
            /** Present only when there is something to say. */
            warnings: z.array(SlotWarning).optional(),
          }),
        },
      },
    },
    400: {
      description:
        "`html_not_allowed`: an `html` Element's HTML (an `{id}.html` Element Slot) holds something that would run: a `<script>`, an event handler, a `javascript:` URL, an `<iframe>`, `<object>` or `<embed>`.",
      content: { "application/json": { schema: ErrorBody } },
    },
    404: {
      description: "No such Template in this Workspace.",
      content: { "application/json": { schema: ErrorBody } },
    },
    409: {
      description:
        "`locked`: the Slot is the text of an Element the Account Locked in this common Template (docs/adr/0067).",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

const notFound = {
  description: "No such Template in this Workspace.",
  content: { "application/json": { schema: ErrorBody } },
};

export const clearSlot = createRoute({
  method: "delete",
  path: "/v1/templates/{key}/slots/{slot}/{locale}",
  summary: "Remove a Slot's draft value in one locale",
  request: {
    params: z.object({ key: TemplateKey, slot: SlotName, locale: Locale }),
  },
  responses: {
    204: { description: "Cleared (also when there was no value)." },
    404: notFound,
    409: {
      description:
        "`locked`: the Slot is the text of an Element the Account Locked in this common Template (docs/adr/0067).",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export const ResolvedSlot = ResolvedValue.extend({
  /** The locale whose value was used, after walking the locale chain. */
  locale: Locale,
}).openapi("ResolvedSlot");

export const ResolvedSlots = z
  .object({
    /**
     * For en-US and every locale the Workspace has a value in: each Slot as a recipient in
     * that locale gets it, the same way publish resolves it.
     */
    locales: z.record(Locale, z.record(SlotName, ResolvedSlot)),
  })
  .openapi("ResolvedSlots");

export const getSlots = createRoute({
  method: "get",
  path: "/v1/templates/{key}/slots",
  summary: "A Template's Slots as resolved per locale, drafts included",
  request: { params: z.object({ key: TemplateKey }) },
  responses: {
    200: {
      description: "Every resolved Slot, per locale.",
      content: { "application/json": { schema: ResolvedSlots } },
    },
    404: notFound,
  },
});

export type SlotName = z.infer<typeof SlotName>;
export type ResolvedSlots = z.infer<typeof ResolvedSlots>;
export type Locale = z.infer<typeof Locale>;
