// #region readme
import { defineTemplate } from "liverymail";
import { z } from "zod";

export const bookingConfirmed = defineTemplate({
  key: "booking.confirmed",
  schema: z.object({
    firstName: z.string(),
    reference: z.string(),
    checkIn: z.iso.date(),
    nights: z.number().int().positive(),
  }),
  sample: { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
});
// #endregion
