// A schema with z.date(), which JSON (and so JSON Schema) can't carry.
import { defineTemplate } from "liverymail";
import { z } from "zod";

export const bookingDated = defineTemplate({
  key: "booking.dated",
  schema: z.object({ checkIn: z.date() }),
  sample: { checkIn: new Date("2026-01-01") },
});
