/**
 * Each property's own Templates, declared next to the code that sends them. `livery push` loads
 * this file and pushes every exported `defineTemplate(...)` (key, JSON Schema and sample payload)
 * into each property's Workspace. Booking confirmed is the Account's common email
 * (common.templates.ts).
 *
 * Each sample covers every variable the Slot copy prints, so publish checks can render it.
 */
import { defineTemplate } from "liverymail";
import { z } from "zod";

const https = z.url({ protocol: /^https$/ });

export const guestWelcome = defineTemplate({
  key: "guest.welcome",
  schema: z.object({ firstName: z.string(), signInUrl: https }),
  sample: { firstName: "Ada", signInUrl: "https://stayline.example/sign-in" },
});

export const passwordReset = defineTemplate({
  key: "password.reset",
  schema: z.object({
    firstName: z.string(),
    resetUrl: https,
    expiresInMinutes: z.number().int().positive(),
  }),
  sample: {
    firstName: "Ada",
    resetUrl: "https://stayline.example/reset/sample-token",
    expiresInMinutes: 30,
  },
});

export const bookingCancelled = defineTemplate({
  key: "booking.cancelled",
  schema: z.object({ firstName: z.string(), reference: z.string(), refund: z.string() }),
  sample: { firstName: "Ada", reference: "SI-1001", refund: "€360.00" },
});

export const invoicePaid = defineTemplate({
  key: "invoice.paid",
  schema: z.object({
    firstName: z.string(),
    invoiceNumber: z.string(),
    amount: z.string(),
    paidOn: z.string(),
  }),
  sample: { firstName: "Ada", invoiceNumber: "INV-0042", amount: "€360.00", paidOn: "9 May 2027" },
});
