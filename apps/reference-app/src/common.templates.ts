/**
 * Stayline's common email, as its app sends it. Stayline's Account designs "Booking confirmed"
 * once and publishes it to every property's Workspace (docs/adr/0060), so it isn't in the
 * Templates file `livery push` sends: this declaration gives the app its payload type, and its
 * schema and sample are what the seed starts the common email from.
 */
import { defineTemplate } from "liverymail";
import { z } from "zod";

export const bookingConfirmed = defineTemplate({
  key: "booking_confirmed",
  schema: z.object({
    firstName: z.string(),
    reference: z.string(),
    checkIn: z.string(),
    nights: z.number().int().positive(),
  }),
  sample: { firstName: "Ada", reference: "SI-1001", checkIn: "12 May 2027", nights: 3 },
});
