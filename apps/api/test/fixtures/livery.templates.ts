// A developer's Template definitions, as `livery push` finds them.
import { defineTemplate } from "liverymail";
import { z } from "zod";

export const bookingConfirmed = defineTemplate({
  key: "booking.confirmed",
  schema: z.object({
    firstName: z.string(),
    reference: z.string(),
    date: z.string(),
  }),
  sample: { firstName: "Ada", reference: "B-1042", date: "12 May" },
});
