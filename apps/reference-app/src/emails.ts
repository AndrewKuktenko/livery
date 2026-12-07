/**
 * Stayline's transactional email, the way an app would write it: one function per event, each
 * mapping domain objects to a Template's payload and calling `livery.send()`. Each property is a
 * Workspace, so the app holds one SDK per property (`createLivery({ apiKey, workspace })` with
 * its Account send key) and sends through the one for the property the guest booked with, in the
 * guest's locale.
 */
import type { Livery, SendResult } from "liverymail";
import type * as common from "./common.templates.ts";
import type * as own from "./livery.templates.ts";
import type { PropertySlug } from "./workspace.ts";

/** Every Template a property's Workspace sends: its own, and the Account's common one. */
export type StaylineTemplates = typeof own & typeof common;

export interface Guest {
  firstName: string;
  email: string;
  locale: string;
}

export interface Booking {
  property: PropertySlug;
  reference: string;
  checkIn: string;
  nights: number;
  total: string;
}

export interface StaylineEmails {
  welcome(property: PropertySlug, guest: Guest, signInUrl: string): Promise<SendResult>;
  passwordReset(property: PropertySlug, guest: Guest, resetUrl: string): Promise<SendResult>;
  bookingConfirmed(guest: Guest, booking: Booking): Promise<SendResult>;
  bookingCancelled(guest: Guest, booking: Booking): Promise<SendResult>;
  invoicePaid(guest: Guest, booking: Booking, invoice: Invoice): Promise<SendResult>;
}

export interface Invoice {
  number: string;
  paidOn: string;
}

/** Who gets the email, in which locale. */
function addressedTo(guest: Guest) {
  return { locale: guest.locale, to: guest.email };
}

/**
 * `Livery<StaylineTemplates>` types each `data` from its Template's Zod schema, so a missing or
 * misspelled variable is a compile error here. The imports are type-only: no Zod at send time.
 * `sdkFor` is the SDK for a property's Workspace.
 */
export function staylineEmails(
  sdkFor: (property: PropertySlug) => Livery<StaylineTemplates>,
): StaylineEmails {
  return {
    welcome: (property, guest, signInUrl) =>
      sdkFor(property).send({
        template: "guest.welcome",
        data: { firstName: guest.firstName, signInUrl },
        ...addressedTo(guest),
      }),
    passwordReset: (property, guest, resetUrl) =>
      sdkFor(property).send({
        template: "password.reset",
        data: { firstName: guest.firstName, resetUrl, expiresInMinutes: 30 },
        ...addressedTo(guest),
      }),
    bookingConfirmed: (guest, booking) =>
      sdkFor(booking.property).send({
        template: "booking_confirmed",
        data: {
          firstName: guest.firstName,
          reference: booking.reference,
          checkIn: booking.checkIn,
          nights: booking.nights,
        },
        ...addressedTo(guest),
      }),
    bookingCancelled: (guest, booking) =>
      sdkFor(booking.property).send({
        template: "booking.cancelled",
        data: { firstName: guest.firstName, reference: booking.reference, refund: booking.total },
        ...addressedTo(guest),
      }),
    invoicePaid: (guest, booking, invoice) =>
      sdkFor(booking.property).send({
        template: "invoice.paid",
        data: {
          firstName: guest.firstName,
          invoiceNumber: invoice.number,
          amount: booking.total,
          paidOn: invoice.paidOn,
        },
        ...addressedTo(guest),
      }),
  };
}
