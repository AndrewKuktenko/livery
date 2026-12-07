// The same Template after a schema change: `firstName` renamed to `givenName`, `date` removed.
import { defineTemplate } from "liverymail";
import { z } from "zod";

export const bookingConfirmed = defineTemplate({
  key: "booking.confirmed",
  schema: z.object({
    givenName: z.string(),
    reference: z.string(),
  }),
  sample: { givenName: "Ada", reference: "B-1042" },
});
