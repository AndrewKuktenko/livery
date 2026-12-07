// livery.templates.mts: an ES module whatever the package's "type", for CommonJS projects.
import { defineTemplate } from "liverymail";
import { z } from "zod";

export const bookingConfirmed = defineTemplate({
  key: "booking.confirmed",
  schema: z.object({ firstName: z.string() }),
  sample: { firstName: "Ada" },
});
