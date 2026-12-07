import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));
const template = "booking.confirmed";
const data = { firstName: "Ada", reference: "B-1042", date: "12 May" };

/** Slot name → locale → Liquid source. */
type SlotValues = Record<string, Record<string, string>>;

describe("Slot locales and the locale chain", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function workspaceWithSlots(slots: SlotValues): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Acme");
    const quiet = { write: () => true };
    const exitCode = await runCli(["push", "--file", templatesFile], {
      env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
      fetch: api.fetch,
      stdout: quiet,
      stderr: quiet,
    });
    expect(exitCode).toBe(0);
    for (const [slot, byLocale] of Object.entries(slots)) {
      for (const [locale, value] of Object.entries(byLocale)) {
        const response = await workspace.put(`/v1/templates/${template}/slots/${slot}/${locale}`, {
          value,
        });
        expect(response.status).toBe(200);
      }
    }
    return workspace;
  }

  async function sdkFor(workspace: WorkspaceSession) {
    return createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
  }

  test("render({ locale }) uses that locale's Slot values", async () => {
    const workspace = await workspaceWithSlots({
      subject: {
        "en-US": "Booking {{ reference }} is confirmed",
        fr: "Réservation {{ reference }} confirmée",
      },
      body: { "en-US": "<p>Hi {{ firstName }}</p>", fr: "<p>Bonjour {{ firstName }}</p>" },
    });
    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);

    const email = await (await sdkFor(workspace)).render({ template, locale: "fr", data });

    expect(email.subject).toBe("Réservation B-1042 confirmée");
    expect(email.html).toContain("<p>Bonjour Ada</p>");
    expect(email.html).not.toContain("Hi Ada");
    expect(email.locale).toBe("fr");
  });

  // docs/adr/0119: a reader in French never gets an English text version beside French HTML.
  test("a language's text version is written in that language or made from its own design, never the one written in English", async () => {
    const workspace = await workspaceWithSlots({
      subject: { "en-US": "Booking", fr: "Réservation" },
      body: { "en-US": "<p>Hi {{ firstName }}</p>", fr: "<p>Bonjour {{ firstName }}</p>" },
      plainText: {
        "en-US": "Hi {{ firstName }}, written by hand",
        de: "Hallo {{ firstName }}, von Hand",
      },
    });
    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);
    const sdk = await sdkFor(workspace);
    const textIn = async (locale: string) => (await sdk.render({ template, locale, data })).text;

    expect(await textIn("en-US")).toBe("Hi Ada, written by hand");
    // French has none of its own: it's made from the French design.
    expect(await textIn("fr")).toContain("Bonjour Ada");
    expect(await textIn("fr")).not.toContain("written by hand");
    // German has its own, and a regional German falls back to it as any text does.
    expect(await textIn("de")).toBe("Hallo Ada, von Hand");
    expect(await textIn("de-AT")).toBe("Hallo Ada, von Hand");
  });

  test("a locale with no values falls back along its chain: fr-CA → fr → en-US", async () => {
    const workspace = await workspaceWithSlots({
      subject: { "en-US": "Confirmed", fr: "Confirmée" },
      body: { "en-US": "<p>Hello</p>", fr: "<p>Bonjour</p>" },
    });
    await workspace.owner.post("/v1/publish");
    const livery = await sdkFor(workspace);

    const canadian = await livery.render({ template, locale: "fr-CA", data });
    expect([canadian.subject, canadian.locale]).toEqual(["Confirmée", "fr"]);
    expect(canadian.html).toContain("<p>Bonjour</p>");

    const german = await livery.render({ template, locale: "de", data });
    expect([german.subject, german.locale]).toEqual(["Confirmed", "en-US"]);
    expect(german.html).toContain("<p>Hello</p>");

    const unspecified = await livery.render({ template, data });
    expect([unspecified.subject, unspecified.locale]).toEqual(["Confirmed", "en-US"]);
  });

  test("the most specific locale wins, and each Slot falls back on its own", async () => {
    const workspace = await workspaceWithSlots({
      subject: { "en-US": "Confirmed", fr: "Confirmée", "fr-CA": "C'est confirmé" },
      body: { "en-US": "<p>Hello</p>", fr: "<p>Bonjour</p>" },
    });
    await workspace.owner.post("/v1/publish");

    const email = await (await sdkFor(workspace)).render({ template, locale: "fr-CA", data });

    expect(email.subject).toBe("C'est confirmé");
    expect(email.html).toContain("<p>Bonjour</p>");
    expect(email.locale).toBe("fr-CA");
  });

  test("a Slot with no en-US value fails the publish and leaves the published Version in place", async () => {
    const workspace = await workspaceWithSlots({
      subject: { "en-US": "Confirmed" },
      body: { "en-US": "<p>Hello</p>" },
    });
    await workspace.owner.post("/v1/publish");
    await workspace.put(`/v1/templates/${template}/slots/body/fr`, { value: "<p>Bonjour</p>" });
    await workspace.put(`/v1/templates/${template}/slots/signoff/fr`, { value: "À bientôt" });
    await workspace.put(`/v1/templates/${template}/slots/signoff/de`, { value: "Bis bald" });
    await workspace.put(`/v1/templates/${template}/slots/note/fr-CA`, { value: "À tantôt" });

    const refused = await workspace.owner.post("/v1/publish");

    expect(refused.status).toBe(422);
    const { error } = (await refused.json()) as { error: { code: string; message: string } };
    expect(error.code).toBe("missing_default_locale");
    // Each Slot with the locales that have it: what to write the en-US for, or remove.
    expect(error.message).toBe(
      `Template "${template}" has no en-US value for Slot "note" (written in fr-CA), "signoff" (written in de, fr). Every Slot needs one: it is where every locale falls back to.`,
    );
    const email = await (await sdkFor(workspace)).render({ template, locale: "fr", data });
    expect([email.version, email.locale]).toEqual([1, "en-US"]);
  });

  test("locales with a script or a numeric region resolve along their chain", async () => {
    const workspace = await workspaceWithSlots({
      subject: { "en-US": "Booking {{ reference }}" },
      body: {
        "en-US": "<p>English</p>",
        "zh-Hant": "<p>繁體中文</p>",
        "es-419": "<p>Español de Latinoamérica</p>",
        "sr-Latn-RS": "<p>Srpski</p>",
      },
    });
    for (const refused of ["zh-hant", "es-latn-419x", "EN-us"]) {
      const response = await workspace.put(`/v1/templates/${template}/slots/body/${refused}`, {
        value: "x",
      });
      expect({ refused, status: response.status }).toEqual({ refused, status: 400 });
    }
    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);

    const livery = await sdkFor(workspace);
    try {
      const render = (locale: string) => livery.render({ template, locale, data });
      expect(await render("zh-Hant-TW")).toMatchObject({ locale: "zh-Hant" });
      expect(await render("es-419")).toMatchObject({ locale: "es-419" });
      expect((await render("sr-Latn-RS")).html).toContain("Srpski");
    } finally {
      livery.close();
    }
  });
});
