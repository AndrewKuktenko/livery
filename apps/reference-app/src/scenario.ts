/**
 * The reference app's run: set Stayline up and publish, then send every Template of every
 * property's Workspace through the SDK (an Account send key, one SDK per Workspace) and the SMTP
 * adapter. The test (local SMTP server) and the smoke run (Mailpit) both call this.
 */
import { smtpAdapter } from "@liverymail/send-smtp";
import { createLivery, type Livery, type SendResult } from "liverymail";
import { staylineEmails, type Booking, type Guest, type StaylineTemplates } from "./emails.ts";
import {
  PROPERTIES,
  seedStayline,
  type LiveryApi,
  type PropertySlug,
  type SeedOptions,
  type Stayline,
} from "./workspace.ts";

export interface Sent {
  template: string;
  property: PropertySlug;
  to: string;
  result: SendResult;
}

/** One guest per property. `handle` makes each email's address unique and traceable. */
const GUESTS: Record<PropertySlug, { firstName: string; handle: string; booking: Booking }> = {
  "metro-suites": {
    firstName: "Amélie",
    handle: "amelie",
    booking: {
      property: "metro-suites",
      reference: "MS-3003",
      checkIn: "20 July 2027",
      nights: 4,
      total: "640,00 $",
    },
  },
  "harbor-lodge": {
    firstName: "Grace",
    handle: "grace",
    booking: {
      property: "harbor-lodge",
      reference: "HL-2002",
      checkIn: "3 June 2027",
      nights: 2,
      total: "£240.00",
    },
  },
  "seaside-inn": {
    firstName: "Ada",
    handle: "ada",
    booking: {
      property: "seaside-inn",
      reference: "SI-1001",
      checkIn: "12 May 2027",
      nights: 3,
      total: "$360.00",
    },
  },
};

/** The address one Template's email from one property goes to. */
export function recipient(property: PropertySlug, template: string): string {
  return `${GUESTS[property].handle}+${template}@${property}.example`;
}

export interface Scenario extends Stayline {
  sent: Sent[];
}

export async function runScenario(
  options: {
    api: LiveryApi;
    /** The API's bundle signing keys, for the SDK's `publicKeys`. */
    publicKeys: Readonly<Record<string, string>>;
    smtpUrl: string;
  } & SeedOptions,
): Promise<Scenario> {
  const { api } = options;
  // Stayline's common email is in French too: Metro Suites' guests read it (docs/adr/0122).
  const stayline = await seedStayline(api, { commonInFrench: true, ...options });

  const adapter = smtpAdapter(options.smtpUrl);
  const sdks = new Map<PropertySlug, Livery<StaylineTemplates>>();
  // One SDK per Workspace, all with the Account's one send key: `workspace` names which.
  const sdkFor = (property: PropertySlug) => {
    let sdk = sdks.get(property);
    if (!sdk) {
      sdk = createLivery<StaylineTemplates>({
        apiKey: stayline.sendKey,
        workspace: stayline.workspaces[property].slug,
        baseUrl: api.baseUrl,
        fetch: api.fetch,
        publicKeys: options.publicKeys,
        cacheDir: false,
        adapter,
      });
      sdks.set(property, sdk);
    }
    return sdk;
  };
  const emails = staylineEmails(sdkFor);
  const sent: Sent[] = [];
  try {
    for (const { slug: property, locale } of PROPERTIES) {
      const { firstName, booking } = GUESTS[property];
      const guest = (template: string): Guest => ({
        firstName,
        locale,
        email: recipient(property, template),
      });
      const record = async (template: string, send: (g: Guest) => Promise<SendResult>) => {
        const g = guest(template);
        sent.push({ template, property, to: g.email, result: await send(g) });
      };
      await record("guest.welcome", (g) =>
        emails.welcome(property, g, "https://stayline.example/sign-in"),
      );
      await record("password.reset", (g) =>
        emails.passwordReset(property, g, `https://stayline.example/reset/${booking.reference}`),
      );
      await record("booking_confirmed", (g) => emails.bookingConfirmed(g, booking));
      await record("booking.cancelled", (g) => emails.bookingCancelled(g, booking));
      await record("invoice.paid", (g) =>
        emails.invoicePaid(g, booking, {
          number: `INV-${booking.reference}`,
          paidOn: "1 May 2027",
        }),
      );
    }
  } finally {
    for (const sdk of sdks.values()) sdk.close();
  }
  return { ...stayline, sent };
}
