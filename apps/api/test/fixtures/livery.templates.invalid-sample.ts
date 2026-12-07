// Template definitions where one sample type-checks but fails its schema's refinement.
import { defineTemplate } from "liverymail";
import { z } from "zod";

export const bookingConfirmed = defineTemplate({
  key: "booking.confirmed",
  schema: z.object({ firstName: z.string() }),
  sample: { firstName: "Ada" },
});

export const guestWelcome = defineTemplate({
  key: "guest.welcome",
  schema: z.object({ firstName: z.string(), signInUrl: z.url({ protocol: /^https$/ }) }),
  sample: { firstName: "Ada", signInUrl: "http://stayline.example/sign-in" },
});
