// Two Template definitions, the second with a key Livery refuses (it isn't lowercase).
import { defineTemplate } from "liverymail";
import { z } from "zod";

export const bookingConfirmed = defineTemplate({
  key: "booking.confirmed",
  schema: z.object({ firstName: z.string() }),
  sample: { firstName: "Ada" },
});

export const userWelcome = defineTemplate({
  key: "user.Welcome",
  schema: z.object({ firstName: z.string() }),
  sample: { firstName: "Ada" },
});
