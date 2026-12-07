import { createRoute, z } from "@hono/zod-openapi";
import { isReservedName, RESERVED_NAME_MESSAGE } from "./names.ts";
import { Locale, ResolvedSlot, SlotDraftValue } from "./slot.ts";

/**
 * The two Slots that are always a Template's own: its subject line and its body. A Shared Slot
 * is part of the frame around them, so it can't take either name.
 */
export const TEMPLATE_ONLY_SLOTS: ReadonlySet<string> = new Set(["subject", "body"]);

/**
 * A Shared Slot's name: a Slot name the Layout reads as `{{ slot.<name> }}`, such as `footer`.
 * Not `subject` or `body`, and not an Element Slot (those belong to a Template's Body design).
 */
export const SharedSlotName = z
  .string()
  .regex(/^[a-z][a-zA-Z0-9_]{0,63}$/, "Use a Slot name like footer")
  .refine((name) => !isReservedName(name), RESERVED_NAME_MESSAGE)
  .refine(
    (name) => !TEMPLATE_ONLY_SLOTS.has(name),
    "subject and body are always a Template's own Slots; name the Shared Slot something else",
  )
  .openapi({ example: "footer" });

const params = z.object({ slot: SharedSlotName, locale: Locale });

export const ResolvedSharedSlots = z
  .object({
    /**
     * For en-US and every locale the Workspace has a value in: each Shared Slot as a recipient
     * in that locale gets it where a Template has no Slot of that name.
     */
    locales: z.record(Locale, z.record(SharedSlotName, ResolvedSlot)),
  })
  .openapi("ResolvedSharedSlots");

export const getSharedSlots = createRoute({
  method: "get",
  path: "/v1/layout/slots",
  summary:
    "The Shared Slots (the Layout's own Slots, read by every Template that has no Slot of that name) as resolved per locale, drafts included",
  responses: {
    200: {
      description: "Every resolved Shared Slot, per locale.",
      content: { "application/json": { schema: ResolvedSharedSlots } },
    },
  },
});

export const setSharedSlot = createRoute({
  method: "put",
  path: "/v1/layout/slots/{slot}/{locale}",
  summary:
    "Set a Shared Slot's value in Liquid (draft until the next publish). Every Template without its own Slot of that name uses it where the Layout reads `{{ slot.<name> }}`.",
  request: {
    params,
    body: { required: true, content: { "application/json": { schema: SlotDraftValue } } },
  },
  responses: {
    200: {
      description: "The stored draft value.",
      content: {
        "application/json": {
          schema: SlotDraftValue.extend({
            slot: SharedSlotName,
            locale: Locale,
            state: z.literal("draft"),
          }),
        },
      },
    },
  },
});

export const clearSharedSlot = createRoute({
  method: "delete",
  path: "/v1/layout/slots/{slot}/{locale}",
  summary: "Remove a Shared Slot's draft value in one locale",
  request: { params },
  responses: {
    204: { description: "Cleared (also when there was no value)." },
  },
});

export type SharedSlotName = z.infer<typeof SharedSlotName>;
export type ResolvedSharedSlots = z.infer<typeof ResolvedSharedSlots>;
