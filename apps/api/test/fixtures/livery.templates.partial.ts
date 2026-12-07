// A new Template, then booking.confirmed with `firstName` renamed: when Slots still use
// `firstName`, Livery accepts the first and refuses the second. (A module's exports come in
// name order, so the names keep that order.)
import { defineTemplate } from "liverymail";
import { z } from "zod";

export const guestWelcome = defineTemplate({
  key: "guest.welcome",
  schema: z.object({ givenName: z.string() }),
  sample: { givenName: "Ada" },
});

export const renamedBookingConfirmed = defineTemplate({
  key: "booking.confirmed",
  schema: z.object({ givenName: z.string(), reference: z.string(), date: z.string() }),
  sample: { givenName: "Ada", reference: "B-1042", date: "12 May" },
});
