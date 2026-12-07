/**
 * The reference app end to end, without Docker: the dev API (`pnpm dev`'s in-memory PGlite) in
 * this process, and a local SMTP server standing in for Mailpit. CI runs the same scenario
 * against a real Mailpit (`pnpm --filter @livery/reference-app smoke`).
 */
import { startDevApi, type DevApi } from "@livery/api";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { missingArrivals } from "../src/arrivals.ts";
import { recipient, runScenario, type Scenario } from "../src/scenario.ts";
import type { PropertySlug } from "../src/workspace.ts";
import { startSmtpServer, type LocalSmtpServer } from "./local-smtp-server.ts";

const TEMPLATES = [
  "guest.welcome",
  "password.reset",
  "booking_confirmed",
  "booking.cancelled",
  "invoice.paid",
];
const PROPERTIES: PropertySlug[] = ["metro-suites", "harbor-lodge", "seaside-inn"];

/** The logo's URL: the design's first image. */
function logoOf(html: string): string | undefined {
  return /<img[^>]*\ssrc="([^"]+)"/.exec(html)?.[1];
}

describe("reference app: one Account, 3 Workspaces, a common email and 4 of their own, sent through SMTP", () => {
  let api: DevApi;
  let smtp: LocalSmtpServer;
  let stayline: Scenario;

  beforeAll(async () => {
    api = await startDevApi({ baseUrl: "http://localhost" });
    smtp = await startSmtpServer();
    stayline = await runScenario({
      api: { baseUrl: "http://localhost", fetch: api.fetch, operator: api.dev },
      publicKeys: api.publicKeys,
      smtpUrl: smtp.url,
    });
  });
  afterAll(async () => {
    await smtp?.close();
    await api?.close();
  });

  test("sends every Template of every property with one Account send key, and each one arrives", () => {
    const { sent } = stayline;
    expect(stayline.sendKey).toMatch(/^lv_live_send_/);
    const sentPairs = sent.map((s) => `${s.template} ${s.property}`);
    expect(new Set(sentPairs)).toEqual(
      new Set(TEMPLATES.flatMap((template) => PROPERTIES.map((p) => `${template} ${p}`))),
    );
    expect(sentPairs).toHaveLength(15);
    expect(sent.filter((s) => !s.result.ok)).toEqual([]);
    expect(smtp.received).toHaveLength(15);
    expect(missingArrivals(sent, smtp.received)).toEqual([]);
  });

  test("the properties are Workspaces of the dev person's Account, by their slugs", () => {
    expect(Object.values(stayline.workspaces).map(({ slug, name }) => [slug, name])).toEqual([
      ["metro-suites", "Metro Suites"],
      ["harbor-lodge", "Harbor Lodge"],
      ["seaside-inn", "Seaside Inn"],
    ]);
    expect(stayline.commonTemplate).toBe("booking_confirmed");
  });

  /** The one email `template` sent from `property`, as the SMTP server parsed it. */
  function received(property: PropertySlug, template: string) {
    const [message] = smtp.received.filter((m) => m.to.includes(recipient(property, template)));
    if (!message) throw new Error(`Nothing arrived for ${template} / ${property}`);
    return message.mail;
  }

  /** The HTML of the welcome email `property` sent. */
  const welcomeHtml = (property: PropertySlug) => received(property, "guest.welcome").html || "";

  test.each([
    ["metro-suites", { name: "Metro Suites", address: "bonjour@metro-suites.example" }],
    ["harbor-lodge", { name: "Harbor Lodge", address: "frontdesk@harbor-lodge.example" }],
    ["seaside-inn", { name: "Seaside Inn", address: "stay@seaside-inn.example" }],
  ] as const)("%s sends from its own sender, with Stayline's reply-to", (property, from) => {
    for (const template of TEMPLATES) {
      const mail = received(property, template);
      expect(mail.from?.value).toEqual([from]);
      expect(mail.replyTo?.value).toEqual([{ name: "", address: "support@stayline.example" }]);
    }
  });

  test("each Workspace's Theme: its own colour, and its own logo, which Livery serves", async () => {
    expect(welcomeHtml("metro-suites")).toContain("#0f766e");
    expect(welcomeHtml("harbor-lodge")).toContain("#b45309");
    expect(welcomeHtml("seaside-inn")).toContain("#0369a1");
    const logos = PROPERTIES.map((property) => logoOf(welcomeHtml(property)));
    expect(new Set(logos).size).toBe(3);
    for (const logo of logos) {
      expect(logo).toMatch(/^http:\/\/localhost\/images\/[0-9a-f-]+\/[0-9a-f]{64}\.png$/);
      const served = await api.fetch(logo!);
      expect(served.status).toBe(200);
      expect(served.headers.get("content-type")).toBe("image/png");
    }
  });

  test("the common Booking confirmed is the Account's one design, with each Workspace's own Theme and details", () => {
    for (const property of PROPERTIES) {
      const mail = received(property, "booking_confirmed");
      // The Account wrote it in French too: Metro Suites' guest reads that, with its own Theme.
      expect(mail.text).toMatch(
        property === "metro-suites"
          ? /nous avons hâte de vous accueillir le .+ pour \d nuits\./
          : /we look forward to seeing you on .+ for \d nights\./,
      );
    }
    expect(received("harbor-lodge", "booking_confirmed").subject).toBe(
      "Booking HL-2002 is confirmed",
    );
    expect(received("harbor-lodge", "booking_confirmed").html).toContain("#b45309");
    expect(received("seaside-inn", "booking_confirmed").text).toContain(
      "Seaside Inn · 14 Beach Drive, Santa Cruz · +1 831 555 0101",
    );
    expect(received("metro-suites", "booking_confirmed").text).toContain(
      "Metro Suites · 500 rue Sainte-Catherine, Montréal",
    );
  });

  test("every email's footer is a design Element reading its Workspace's details", () => {
    for (const property of PROPERTIES) {
      for (const template of TEMPLATES) {
        expect(received(property, template).text).toContain(
          "You get this email about a stay you booked with Stayline.",
        );
      }
    }
    expect(received("harbor-lodge", "invoice.paid").text).toContain(
      "Harbor Lodge · 2 Quay Road, Falmouth",
    );
  });

  test("each guest reads their own locale: fr-CA falls back to fr, en-GB to en-US", () => {
    const subjects = (property: PropertySlug) =>
      TEMPLATES.map((t) => received(property, t).subject);
    expect(subjects("metro-suites")).toEqual([
      "Bienvenue au Metro Suites, Amélie",
      "Réinitialisez votre mot de passe",
      // The common email, in the French the Account wrote for every property.
      "Réservation MS-3003 confirmée",
      "Réservation MS-3003 annulée",
      "Facture INV-MS-3003 payée",
    ]);
    expect(subjects("harbor-lodge")).toEqual([
      "Welcome to Harbor Lodge, Grace",
      "Reset your password",
      "Booking HL-2002 is confirmed",
      "Booking HL-2002 was cancelled",
      "Invoice INV-HL-2002 is paid",
    ]);
    expect(received("metro-suites", "booking.cancelled").text).toContain(
      "la réservation MS-3003 est annulée",
    );
  });
});
