// A schema with an integer, which Zod bounds to the safe-integer range in JSON Schema.
import { defineTemplate } from "liverymail";
import { z } from "zod";

export const orderReceipt = defineTemplate({
  key: "order.receipt",
  schema: z.object({ items: z.number().int(), nights: z.number().int().min(1) }),
  sample: { items: 2, nights: 3 },
});
