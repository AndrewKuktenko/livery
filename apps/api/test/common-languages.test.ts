/**
 * Common emails in several languages (docs/superpowers/specs/2026-11-23-common-email-languages-design.md):
 * the Account writes a common email's other languages beside its English, once, and every
 * Workspace's copy gets them with the email, Locked blocks included. English stays the base
 * (docs/adr/0119), and an email with English alone is stored, published and delivered as it
 * always was.
 */
import {
  canonicalJson,
  type CommonContent,
  type CommonPreview,
  type CommonTemplateWithDraft,
  type CommonTemplateWorkspace,
  type Drafts,
  type Starter,
  type Template,
} from "@livery/contract";
import { eq } from "drizzle-orm";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { withAccount } from "../src/db/client.ts";
import { commonTemplates } from "../src/db/schema.ts";
import {
  BASE_URL,
  createTestApi,
  type Person,
  type TestApi,
  type WorkspaceSession,
} from "./harness.ts";

async function expectStatus(response: Promise<Response>, status: number): Promise<unknown> {
  const settled = await response;
  const text = await settled.text();
  expect({ status: settled.status, body: text }).toMatchObject({ status });
  return text ? (JSON.parse(text) as unknown) : undefined;
}

const TITLE = "el_title.text";
const INTRO = "el_intro.text";
const FOOTER = "el_footer.text";

/** A common "Booking confirmed" from the Welcome Starter, in English. */
async function bookingConfirmed(admin: Person, base: string) {
  const made = (await expectStatus(
    admin.post(base, { name: "Booking confirmed", starter: "welcome" }),
    201,
  )) as CommonTemplateWithDraft;
  await expectStatus(
    admin.put(`${base}/${made.id}/texts/${TITLE}`, { value: "Your stay is booked" }),
    200,
  );
  return made;
}

async function draftOf(admin: Person, base: string, id: string): Promise<CommonContent> {
  const read = (await expectStatus(admin.get(`${base}/${id}`), 200)) as CommonTemplateWithDraft;
  return read.draft;
}

/** A Workspace as someone who manages it reaches it, with a send key of its own. */
interface Place {
  owner: Person;
  sendKey: string;
}

async function templateIn(caller: Person, key: string): Promise<Template> {
  return (await expectStatus(caller.get(`/v1/templates/${key}`), 200)) as Template;
}

/**
 * The drafts a Workspace holds under an email's key, by draft path: its design (as canonical
 * JSON, whatever order its keys were stored in) and each text at its locale.
 */
async function draftsOf(caller: Person, key: string): Promise<Record<string, string>> {
  const { values } = (await expectStatus(caller.get("/v1/drafts"), 200)) as Drafts;
  const design = `templates/${key}/body-design`;
  return Object.fromEntries(
    Object.entries(values)
      .filter(([path]) => path.startsWith(`templates/${key}/`))
      .map(([path, value]) => [path, path === design ? canonicalJson(JSON.parse(value)) : value]),
  );
}

/** The published bundle a Workspace's app gets, by its content address. */
async function bundleOf(workspace: WorkspaceSession, sendKey: string): Promise<string> {
  const manifest = (await expectStatus(workspace.withKey(sendKey).get("/v1/bundle"), 200)) as {
    sha256: string;
  };
  return manifest.sha256;
}

/** A second Workspace of `maple`'s Account, as the Account's Owner reaches it. */
async function sibling(maple: WorkspaceSession, name: string): Promise<Place> {
  const { workspaceId } = (await expectStatus(
    maple.owner.post("/v1/workspaces", { name, accountId: maple.accountId }),
    201,
  )) as { workspaceId: string };
  const owner = maple.owner.in(workspaceId);
  const { key } = (await expectStatus(
    owner.post("/v1/keys", { kind: "send", mode: "live", name: "send" }),
    201,
  )) as { key: string };
  return { owner, sendKey: key };
}

/** What an email in English alone puts in a copy's drafts: its design and its en-US text. */
function englishPaths(key: string, content: CommonContent): Record<string, string> {
  const paths: Record<string, string> = {
    [`templates/${key}/body-design`]: canonicalJson(content.design),
    [`templates/${key}/slots/subject/en-US`]: content.subject,
    [`templates/${key}/slots/preheader/en-US`]: content.preheader,
  };
  for (const [slot, text] of Object.entries(content.texts)) {
    paths[`templates/${key}/slots/${slot}/en-US`] = text;
  }
  return paths;
}

describe("Common emails in several languages", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  /** The email as the Workspace's app gets it for a recipient of `locale`. */
  async function sent(place: Place, template: string, locale?: string) {
    const livery = createLivery({
      apiKey: place.sendKey,
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      return await livery.render({ template, data: { firstName: "Ada" }, locale });
    } finally {
      livery.close();
    }
  }

  /** Publishes the draft, and waits for it to reach every Workspace. */
  async function publish(admin: Person, base: string, id: string) {
    await expectStatus(admin.post(`${base}/${id}/publish`), 201);
    await api.jobsDone();
  }

  /** An Account, its Owner naming no Workspace, and its common emails' path. */
  async function account() {
    const maple = await api.createWorkspace("Maple Court");
    const admin = maple.owner.in("");
    const base = `/v1/accounts/${maple.accountId}/common-templates`;
    return { maple, admin, base, accountId: maple.accountId };
  }

  /** The common email's row as the database holds it: what is stored, not what a route answers. */
  async function stored(accountId: string, id: string) {
    const [row] = await withAccount(api.db, accountId, (tx) =>
      tx
        .select({ draft: commonTemplates.draft, published: commonTemplates.published })
        .from(commonTemplates)
        .where(eq(commonTemplates.id, id)),
    );
    return row!;
  }

  describe("written by the Account", () => {
    test("a block's text, the subject and the preview text are written in French beside the English", async () => {
      const { admin, base } = await account();
      const made = await bookingConfirmed(admin, base);
      const texts = `${base}/${made.id}/texts`;

      expect(
        await expectStatus(admin.put(`${texts}/${TITLE}/fr`, { value: "Votre séjour" }), 200),
      ).toEqual({ slot: TITLE, value: "Votre séjour" });
      await expectStatus(admin.put(`${texts}/subject/fr`, { value: "Bienvenue !" }), 200);
      await expectStatus(admin.put(`${texts}/preheader/fr`, { value: "Votre compte" }), 200);
      await expectStatus(admin.put(`${texts}/subject/de`, { value: "Willkommen!" }), 200);

      const draft = await draftOf(admin, base, made.id);
      expect(draft.translations).toEqual({
        fr: {
          subject: "Bienvenue !",
          preheader: "Votre compte",
          texts: { [TITLE]: "Votre séjour" },
        },
        de: { subject: "Willkommen!", texts: {} },
      });
      // The English is where it was.
      expect(draft.subject).toBe("Welcome aboard!");
      expect(draft.texts[TITLE]).toBe("Your stay is booked");

      // Only a text the email has, as in English.
      await expectStatus(admin.put(`${texts}/el_nowhere.text/fr`, { value: "Rien" }), 400);
      await expectStatus(
        admin.put(`${base}/${crypto.randomUUID()}/texts/subject/fr`, { value: "Rien" }),
        404,
      );
    });

    test("emptying a text drops it, and the last one leaves no translations at all", async () => {
      const { admin, base, accountId } = await account();
      const made = await bookingConfirmed(admin, base);
      const texts = `${base}/${made.id}/texts`;
      const before = canonicalJson((await stored(accountId, made.id)).draft);
      await expectStatus(admin.put(`${texts}/${TITLE}/fr`, { value: "Votre séjour" }), 200);
      await expectStatus(admin.put(`${texts}/subject/fr`, { value: "Bienvenue !" }), 200);
      await expectStatus(admin.put(`${texts}/preheader/fr`, { value: "Votre compte" }), 200);

      await expectStatus(admin.delete(`${texts}/subject/fr`), 204);
      expect((await draftOf(admin, base, made.id)).translations).toEqual({
        fr: { preheader: "Votre compte", texts: { [TITLE]: "Votre séjour" } },
      });
      // An empty value empties it too, as it does in English.
      await expectStatus(admin.put(`${texts}/preheader/fr`, { value: "" }), 200);
      expect((await draftOf(admin, base, made.id)).translations).toEqual({
        fr: { texts: { [TITLE]: "Votre séjour" } },
      });
      await expectStatus(admin.delete(`${texts}/${TITLE}/fr`), 204);
      const { draft } = await stored(accountId, made.id);
      expect(Object.hasOwn(draft, "translations")).toBe(false);
      // Stored as it was before French was ever written.
      expect(canonicalJson(draft)).toBe(before);
      // Emptying what isn't there is fine.
      await expectStatus(admin.delete(`${texts}/subject/fr`), 204);
      expect(Object.hasOwn((await stored(accountId, made.id)).draft, "translations")).toBe(false);
    });

    test("English, and a code no recipient's language resolves to, aren't languages to write in", async () => {
      const { admin, base, accountId } = await account();
      const made = await bookingConfirmed(admin, base);
      for (const locale of ["en-US", "en", "fre", "xx", "FR", "fr_CA"]) {
        for (const refused of [
          admin.put(`${base}/${made.id}/texts/subject/${locale}`, { value: "Bienvenue !" }),
          admin.delete(`${base}/${made.id}/texts/subject/${locale}`),
          admin.delete(`${base}/${made.id}/languages/${locale}`),
        ]) {
          expect(await expectStatus(refused, 400)).toMatchObject({
            error: { code: "invalid_request" },
          });
        }
      }
      expect(Object.hasOwn((await stored(accountId, made.id)).draft, "translations")).toBe(false);
      // A region's own text is a language: fr-CA beside fr.
      await expectStatus(
        admin.put(`${base}/${made.id}/texts/subject/fr-CA`, { value: "Bienvenue !" }),
        200,
      );
    });

    test("a design save that removes a block removes its text in every language, and says so", async () => {
      const { admin, base } = await account();
      const made = await bookingConfirmed(admin, base);
      const texts = `${base}/${made.id}/texts`;
      await expectStatus(admin.put(`${texts}/${FOOTER}/fr`, { value: "<p>Pied</p>" }), 200);
      await expectStatus(admin.put(`${texts}/${FOOTER}/de`, { value: "<p>Fuß</p>" }), 200);
      await expectStatus(admin.put(`${texts}/${TITLE}/fr`, { value: "Votre séjour" }), 200);

      const without = {
        ...made.draft.design,
        elements: made.draft.design.elements.filter((e) => e.id !== "el_footer"),
      };
      const set = (await expectStatus(
        admin.put(`${base}/${made.id}/design`, { design: without }),
        200,
      )) as { removedSlots: string[] };
      // The English first, then each other language's, by its code.
      expect(set.removedSlots).toEqual([
        `templates/${made.key}/slots/${FOOTER}/en-US`,
        `templates/${made.key}/slots/${FOOTER}/de`,
        `templates/${made.key}/slots/${FOOTER}/fr`,
      ]);
      const draft = await draftOf(admin, base, made.id);
      // German had nothing else: it's gone whole. French keeps its title.
      expect(draft.translations).toEqual({ fr: { texts: { [TITLE]: "Votre séjour" } } });

      // A save that removes nothing reports nothing, and keeps the French.
      const again = (await expectStatus(
        admin.put(`${base}/${made.id}/design`, { design: without }),
        200,
      )) as { removedSlots: string[] };
      expect(again.removedSlots).toEqual([]);
      expect((await draftOf(admin, base, made.id)).translations).toEqual(draft.translations);
    });

    test("removing a language takes all of its text out of the draft, and no other's", async () => {
      const { admin, base } = await account();
      const made = await bookingConfirmed(admin, base);
      const texts = `${base}/${made.id}/texts`;
      await expectStatus(admin.put(`${texts}/subject/fr`, { value: "Bienvenue !" }), 200);
      await expectStatus(admin.put(`${texts}/${TITLE}/fr`, { value: "Votre séjour" }), 200);
      await expectStatus(admin.put(`${texts}/${TITLE}/de`, { value: "Ihr Aufenthalt" }), 200);

      await expectStatus(admin.delete(`${base}/${made.id}/languages/fr`), 204);
      const draft = await draftOf(admin, base, made.id);
      expect(draft.translations).toEqual({ de: { texts: { [TITLE]: "Ihr Aufenthalt" } } });
      expect(draft.texts[TITLE]).toBe("Your stay is booked");

      // Again, and the last one: nothing is left of either.
      await expectStatus(admin.delete(`${base}/${made.id}/languages/fr`), 204);
      await expectStatus(admin.delete(`${base}/${made.id}/languages/de`), 204);
      expect(Object.hasOwn(await draftOf(admin, base, made.id), "translations")).toBe(false);
      await expectStatus(admin.delete(`${base}/${crypto.randomUUID()}/languages/fr`), 404);
    });

    test("an email in English alone is stored as it always was: no translations, drafted or published", async () => {
      const { admin, base, accountId } = await account();
      const made = await bookingConfirmed(admin, base);
      await expectStatus(admin.put(`${base}/${made.id}/texts/subject`, { value: "Booked!" }), 200);
      await expectStatus(admin.put(`${base}/${made.id}/locks/el_footer`, {}), 200);
      await expectStatus(
        admin.put(`${base}/${made.id}/design`, { design: made.draft.design }),
        200,
      );
      await expectStatus(admin.post(`${base}/${made.id}/publish`), 201);
      await api.jobsDone();

      const { draft, published } = await stored(accountId, made.id);
      const keys = ["design", "locked", "preheader", "sample", "schema", "subject", "texts"];
      expect(Object.keys(draft).toSorted()).toEqual(keys);
      expect(Object.keys(published!).toSorted()).toEqual(keys);
      expect(canonicalJson(published)).toBe(canonicalJson(draft));
      // Nothing new to publish, as before.
      expect(await expectStatus(admin.post(`${base}/${made.id}/publish`), 409)).toMatchObject({
        error: { code: "no_changes" },
      });
    });

    test("a template saved from a common email takes its English only", async () => {
      const { admin, base, accountId } = await account();
      const made = await bookingConfirmed(admin, base);
      await expectStatus(
        admin.put(`${base}/${made.id}/texts/${TITLE}/fr`, { value: "Votre séjour" }),
        200,
      );
      const saved = (await expectStatus(
        admin.post(`/v1/accounts/${accountId}/starters`, {
          name: "Booking",
          commonTemplate: made.id,
        }),
        201,
      )) as Starter;
      const from = (await expectStatus(
        admin.post(base, { name: "Another booking", starter: saved.id }),
        201,
      )) as CommonTemplateWithDraft;
      expect(from.draft.texts[TITLE]).toBe("Your stay is booked");
      expect(Object.hasOwn(from.draft, "translations")).toBe(false);
      expect(JSON.stringify(from.draft)).not.toContain("Votre séjour");
    });

    test("the Account's Audit log names the language a text was written in", async () => {
      const { admin, base, accountId } = await account();
      const made = await bookingConfirmed(admin, base);
      const texts = `${base}/${made.id}/texts`;
      await expectStatus(admin.put(`${texts}/subject/fr`, { value: "Bienvenue !" }), 200);
      await expectStatus(admin.put(`${texts}/preheader/fr-CA`, { value: "Votre compte" }), 200);
      await expectStatus(admin.put(`${texts}/${INTRO}/fr`, { value: "<p>Bonjour</p>" }), 200);
      await expectStatus(admin.delete(`${texts}/${INTRO}/fr`), 204);
      await expectStatus(admin.delete(`${base}/${made.id}/languages/fr`), 204);

      const { events } = (await expectStatus(
        admin.get(`/v1/accounts/${accountId}/audit`),
        200,
      )) as { events: { summary: string }[] };
      expect(
        events
          .map((event) => event.summary)
          .toReversed()
          .slice(-5),
      ).toEqual([
        "Changed the subject of the common email Booking confirmed (French)",
        "Changed the preview text of the common email Booking confirmed (French (Canada))",
        "Changed the words of the common email Booking confirmed (French)",
        "Changed the words of the common email Booking confirmed (French)",
        "Removed French from the common email Booking confirmed",
      ]);
      expect(JSON.stringify(events)).not.toMatch(/\((fr|fr-CA)\)|locale/);
    });
  });

  describe("checked, previewed and compared in every language", () => {
    /** The Welcome Starter's First name, with a Unit beside it. */
    const UNIT = {
      schema: {
        type: "object",
        properties: {
          firstName: { type: "string", title: "First name" },
          unit: { type: "string", title: "Unit" },
        },
      },
      sample: { firstName: "Ada", unit: "4B" },
    };
    const FIRST_NAME_ONLY = {
      schema: { type: "object", properties: { firstName: UNIT.schema.properties.firstName } },
      sample: { firstName: "Ada" },
    };

    test("the preview and Send test render the language asked for, and the English where it has no text", async () => {
      const { maple, admin, base } = await account();
      const made = await bookingConfirmed(admin, base);
      const texts = `${base}/${made.id}/texts`;
      await expectStatus(admin.put(`${texts}/subject/fr`, { value: "Bienvenue !" }), 200);
      await expectStatus(admin.put(`${texts}/${TITLE}/fr`, { value: "Votre séjour" }), 200);
      const preview = async (locale?: string) =>
        (await expectStatus(
          admin.post(`${base}/${made.id}/preview`, { workspace: maple.workspaceId, locale }),
          200,
        )) as CommonPreview;

      const french = await preview("fr");
      expect(french.subject).toBe("Bienvenue !");
      expect(french.inbox.phoneSubject).toBe("Bienvenue !");
      expect(french.html).toContain("Votre séjour");
      expect(french.html).not.toContain("Your stay is booked");
      // The intro has no French: its English shows.
      expect(french.html).toContain("We're glad you're here.");
      // A region reads its language's text; English, and no language named, the English.
      expect((await preview("fr-CA")).subject).toBe("Bienvenue !");
      for (const english of [await preview(), await preview("en-US"), await preview("de")]) {
        expect(english.subject).toBe("Welcome aboard!");
        expect(english.html).toContain("Your stay is booked");
        expect(english.html).not.toContain("Votre séjour");
      }
      await expectStatus(
        admin.post(`${base}/${made.id}/preview`, {
          workspace: maple.workspaceId,
          locale: "French",
        }),
        400,
      );

      const answer = (await expectStatus(
        admin.post(`${base}/${made.id}/test`, { workspace: maple.workspaceId, locale: "fr" }),
        201,
      )) as { subject: string; locale: string };
      expect(answer).toMatchObject({ subject: "[Test] Bienvenue !", locale: "fr" });
      const mail = api.testSends.at(-1)!;
      expect(mail.subject).toBe("[Test] Bienvenue !");
      expect(mail.html).toContain("Votre séjour");
      expect(mail.text).toContain("We're glad you're here.");
      // Without one, the English, as before.
      expect(
        await expectStatus(
          admin.post(`${base}/${made.id}/test`, { workspace: maple.workspaceId }),
          201,
        ),
      ).toMatchObject({ subject: "[Test] Welcome aboard!", locale: "en-US" });
    });

    test("a Workspace compares the Account's newest revision in the language it reads", async () => {
      const { maple, admin, base } = await account();
      const made = await bookingConfirmed(admin, base);
      await expectStatus(
        admin.put(`${base}/${made.id}/texts/${TITLE}/fr`, { value: "Votre séjour" }),
        200,
      );
      await expectStatus(admin.post(`${base}/${made.id}/publish`), 201);
      await api.jobsDone();

      const compare = async (query: string) =>
        (await expectStatus(
          maple.owner.get(`/v1/templates/${made.key}/common/preview${query}`),
          200,
        )) as CommonPreview;
      expect((await compare("?locale=fr")).html).toContain("Votre séjour");
      expect((await compare("?locale=fr")).html).not.toContain("Your stay is booked");
      expect((await compare("")).html).toContain("Your stay is booked");
      await expectStatus(
        maple.owner.get(`/v1/templates/${made.key}/common/preview?locale=French`),
        400,
      );
    });

    test("a text another language has and English lost holds the publish: nothing reaches a Workspace", async () => {
      const { maple, admin, base } = await account();
      const made = await bookingConfirmed(admin, base);
      const texts = `${base}/${made.id}/texts`;
      await expectStatus(admin.put(`${texts}/${TITLE}/fr`, { value: "Votre séjour" }), 200);
      await expectStatus(admin.post(`${base}/${made.id}/publish`), 201);
      await api.jobsDone();

      // Emptying the English is not refused: the designer saves a block's text one language at
      // a time.
      await expectStatus(admin.delete(`${texts}/${TITLE}`), 204);
      const refused = (await expectStatus(admin.post(`${base}/${made.id}/publish`), 422)) as {
        error: { code: string; message: string; checks: { check: string; level: string }[] };
      };
      expect(refused.error.code).toBe("missing_default_locale");
      expect(refused.error.message).toContain(`"${TITLE}" (written in fr)`);
      expect(refused.error.checks).toContainEqual(
        expect.objectContaining({ check: "slots", level: "error" }),
      );
      // The same for a subject French has and English lost.
      await expectStatus(admin.put(`${texts}/${TITLE}`, { value: "Your stay is booked" }), 200);
      await expectStatus(admin.put(`${texts}/subject/fr`, { value: "Bienvenue !" }), 200);
      await expectStatus(admin.put(`${texts}/subject`, { value: "" }), 200);
      expect(await expectStatus(admin.post(`${base}/${made.id}/publish`), 422)).toMatchObject({
        error: { code: "missing_default_locale" },
      });
      await api.jobsDone();

      // Still the first revision, in the Account and in its Workspaces.
      const read = (await expectStatus(
        admin.get(`${base}/${made.id}`),
        200,
      )) as CommonTemplateWithDraft;
      expect(read).toMatchObject({ revision: 1, unpublishedChanges: true });
      const { workspaces } = (await expectStatus(
        admin.get(`${base}/${made.id}/workspaces`),
        200,
      )) as { workspaces: CommonTemplateWorkspace[] };
      expect(workspaces.map((w) => [w.state, w.revision])).toEqual([
        ["using", 1],
        ["using", 1],
      ]);
      const live = (await expectStatus(
        maple.owner.post("/v1/preview", { template: made.key }),
        200,
      )) as { subject: string; html: string };
      expect(live.subject).toBe("Welcome aboard!");
      expect(live.html).toContain("Your stay is booked");
    });

    test("a detail only another language's text reads can't be removed, and the refusal names the language", async () => {
      const { admin, base } = await account();
      const made = await bookingConfirmed(admin, base);
      const details = `${base}/${made.id}/details`;
      await expectStatus(admin.put(details, UNIT), 200);
      await expectStatus(
        admin.put(`${base}/${made.id}/texts/${TITLE}/fr`, {
          value: "<h1>Logement {{ unit }}</h1>",
        }),
        200,
      );
      await expectStatus(
        admin.put(`${base}/${made.id}/texts/subject/fr-CA`, { value: "Logement {{ unit }}" }),
        200,
      );

      const refused = (await expectStatus(admin.put(details, FIRST_NAME_ONLY), 409)) as {
        error: { code: string; message: string; slots: unknown[] };
      };
      expect(refused.error.code).toBe("variables_in_use");
      expect(refused.error.slots).toEqual([
        { template: made.key, slot: TITLE, locale: "fr", variables: ["unit"] },
        { template: made.key, slot: "subject", locale: "fr-CA", variables: ["unit"] },
      ]);
      expect(refused.error.message).toContain(`"${TITLE}" (French) uses unit`);
      expect(refused.error.message).toContain(`"subject" (French (Canada)) uses unit`);
      expect((await draftOf(admin, base, made.id)).schema).toEqual(UNIT.schema);

      // Taken out of both, it goes.
      await expectStatus(admin.delete(`${base}/${made.id}/languages/fr`), 204);
      await expectStatus(admin.delete(`${base}/${made.id}/languages/fr-CA`), 204);
      await expectStatus(admin.put(details, FIRST_NAME_ONLY), 200);
    });

    test("an Account field only another language's text reads can't be removed, and the refusal names the language", async () => {
      const { admin, base, accountId } = await account();
      const fields = `/v1/accounts/${accountId}/fields`;
      await expectStatus(
        admin.post(fields, {
          key: "move_out_date",
          name: "Move-out date",
          type: "date",
          example: "2027-01-31",
        }),
        201,
      );
      const made = await bookingConfirmed(admin, base);
      await expectStatus(
        admin.put(`${base}/${made.id}/texts/${TITLE}/fr`, {
          value: "<h1>Départ le {{ move_out_date }}</h1>",
        }),
        200,
      );

      const refused = (await expectStatus(admin.delete(`${fields}/move_out_date`), 409)) as {
        error: { code: string; message: string; uses: unknown[] };
      };
      expect(refused.error.code).toBe("field_in_use");
      expect(refused.error.uses).toEqual([
        expect.objectContaining({ email: "Booking confirmed", where: "common", languages: ["fr"] }),
      ]);
      expect(refused.error.message).toContain("common email “Booking confirmed” (French)");

      // Read by the English too, the email is named alone, as it always was.
      await expectStatus(
        admin.put(`${base}/${made.id}/texts/subject`, { value: "Out on {{ move_out_date }}" }),
        200,
      );
      const both = (await expectStatus(admin.delete(`${fields}/move_out_date`), 409)) as {
        error: { message: string; uses: object[] };
      };
      expect(both.error.uses).toEqual([
        { workspace: expect.any(String), email: "Booking confirmed", where: "common" },
      ]);
      expect(both.error.message).not.toContain("French");
    });

    test("what a Publish sends says a text changed in another language, by the language's name", async () => {
      const { admin, base } = await account();
      const made = await bookingConfirmed(admin, base);
      const texts = `${base}/${made.id}/texts`;
      const changes = async () =>
        ((await expectStatus(admin.get(`${base}/${made.id}`), 200)) as CommonTemplateWithDraft)
          .changes;
      await expectStatus(admin.put(`${texts}/${TITLE}/fr`, { value: "Votre séjour" }), 200);
      await expectStatus(admin.put(`${texts}/preheader/fr`, { value: "Votre compte" }), 200);
      await expectStatus(admin.post(`${base}/${made.id}/publish`), 201);
      await api.jobsDone();
      expect(await changes()).toEqual([]);

      // Only French differs from the revision: each change is its own, named "French".
      await expectStatus(
        admin.put(`${texts}/${TITLE}/fr`, { value: "Votre séjour vous attend" }),
        200,
      );
      expect(await changes()).toEqual([
        { kind: "changed", what: "French: Text “Votre séjour vous attend”" },
      ]);
      await expectStatus(admin.put(`${texts}/subject/fr`, { value: "Bienvenue !" }), 200);
      await expectStatus(admin.delete(`${texts}/preheader/fr`), 204);
      await expectStatus(admin.put(`${texts}/${INTRO}/fr-CA`, { value: "<p>Allô</p>" }), 200);
      await expectStatus(admin.delete(`${texts}/${TITLE}/fr`), 204);
      expect(await changes()).toEqual([
        { kind: "added", what: "French: Subject" },
        { kind: "removed", what: "French: Preview text" },
        { kind: "removed", what: "French: Text “Votre séjour”" },
        { kind: "added", what: "French (Canada): Text “Allô”" },
      ]);

      // A block changed in English and in French says both; one added or removed says itself.
      await expectStatus(admin.put(`${texts}/${TITLE}`, { value: "See you soon" }), 200);
      const said = await changes();
      expect(said).toContainEqual({ kind: "changed", what: "Text “See you soon”" });
      expect(said).toContainEqual({ kind: "removed", what: "French: Text “Votre séjour”" });
      expect(JSON.stringify(said)).not.toMatch(/el_|locale|\bfr\b/);
    });

    test("a Locked block whose other language alone reads a detail: an own version gets that detail with it", async () => {
      const { maple, admin, base } = await account();
      const made = await bookingConfirmed(admin, base);
      await expectStatus(admin.post(`${base}/${made.id}/publish`), 201);
      await api.jobsDone();
      // Maple Court makes the email its own.
      await expectStatus(
        maple.owner.put(`/v1/templates/${made.key}/slots/${TITLE}/en-US`, { value: "Maple's own" }),
        200,
      );
      await expectStatus(maple.owner.post("/v1/publish", { only: { templates: [made.key] } }), 201);

      await expectStatus(admin.put(`${base}/${made.id}/details`, UNIT), 200);
      await expectStatus(admin.put(`${base}/${made.id}/locks/el_footer`, {}), 200);
      await expectStatus(
        admin.put(`${base}/${made.id}/texts/${FOOTER}/fr`, { value: "<p>Logement {{ unit }}</p>" }),
        200,
      );
      await expectStatus(admin.post(`${base}/${made.id}/publish`), 201);
      await api.jobsDone();

      const own = (await expectStatus(
        maple.owner.get(`/v1/templates/${made.key}`),
        200,
      )) as Template;
      expect(own.common).toMatchObject({ mode: "own", updated: true });
      expect(own.schema.properties).toMatchObject({ unit: UNIT.schema.properties.unit });
      expect(own.sample).toMatchObject({ unit: "4B" });
    });
  });

  describe("delivered to every Workspace", () => {
    test("an email in English alone is delivered as it always was: its en-US text and nothing else", async () => {
      const { maple, admin, base, accountId } = await account();
      const made = await bookingConfirmed(admin, base);
      await publish(admin, base, made.id);
      const place = { owner: maple.owner, sendKey: await maple.sdkKey() };

      const { published } = await stored(accountId, made.id);
      expect(Object.hasOwn(published!, "translations")).toBe(false);
      expect(await draftsOf(place.owner, made.key)).toEqual(englishPaths(made.key, published!));
      expect(await templateIn(place.owner, made.key)).toMatchObject({
        common: { mode: "common", basedOnRevision: 1, revision: 1, locked: [], languages: [] },
      });
      const { locales } = (await expectStatus(
        place.owner.get(`/v1/templates/${made.key}/slots`),
        200,
      )) as { locales: Record<string, unknown> };
      expect(Object.keys(locales)).toEqual(["en-US"]);

      // The bundle its app gets is, byte for byte, the one the same email written in a Workspace
      // by hand makes: one in another Account, which no delivery wrote.
      const other = await api.createWorkspace("Maple Court");
      await expectStatus(
        other.owner.put(`/v1/templates/${made.key}`, {
          schema: published!.schema,
          sample: published!.sample,
          source: "editor",
          name: "Booking confirmed",
        }),
        200,
      );
      await expectStatus(
        other.owner.put(`/v1/templates/${made.key}/body-design`, { design: published!.design }),
        200,
      );
      const { subject, preheader, texts } = published!;
      for (const [slot, value] of Object.entries({ subject, preheader, ...texts })) {
        await expectStatus(
          other.owner.put(`/v1/templates/${made.key}/slots/${slot}/en-US`, { value }),
          200,
        );
      }
      await expectStatus(other.owner.post("/v1/publish", { only: { templates: [made.key] } }), 201);
      expect(await draftsOf(other.owner, made.key)).toEqual(await draftsOf(place.owner, made.key));
      expect(await bundleOf(maple, place.sendKey)).toBe(
        await bundleOf(other, await other.sdkKey()),
      );

      // Nothing new to publish, and nothing delivered again.
      expect(await expectStatus(admin.post(`${base}/${made.id}/publish`), 409)).toMatchObject({
        error: { code: "no_changes" },
      });
      // A second revision in English still writes en-US alone.
      await expectStatus(admin.put(`${base}/${made.id}/texts/subject`, { value: "Booked!" }), 200);
      await publish(admin, base, made.id);
      const second = (await stored(accountId, made.id)).published!;
      expect(await draftsOf(place.owner, made.key)).toEqual(englishPaths(made.key, second));
    });

    test("every language the Account wrote reaches a copy, and a recipient reads theirs", async () => {
      const { maple, admin, base, accountId } = await account();
      const made = await bookingConfirmed(admin, base);
      const texts = `${base}/${made.id}/texts`;
      await expectStatus(admin.put(`${texts}/subject/fr`, { value: "Bienvenue !" }), 200);
      await expectStatus(admin.put(`${texts}/${TITLE}/fr`, { value: "Votre séjour" }), 200);
      await expectStatus(admin.put(`${texts}/preheader/de`, { value: "Ihr Konto" }), 200);
      await publish(admin, base, made.id);
      const place = { owner: maple.owner, sendKey: await maple.sdkKey() };

      // The English paths as ever, and each other language's text at its own.
      const { published } = await stored(accountId, made.id);
      expect(await draftsOf(place.owner, made.key)).toEqual({
        ...englishPaths(made.key, published!),
        [`templates/${made.key}/slots/subject/fr`]: "Bienvenue !",
        [`templates/${made.key}/slots/${TITLE}/fr`]: "Votre séjour",
        [`templates/${made.key}/slots/preheader/de`]: "Ihr Konto",
      });
      expect((await templateIn(place.owner, made.key)).common).toMatchObject({
        mode: "common",
        languages: ["de", "fr"],
      });

      const french = await sent(place, made.key, "fr");
      expect(french.subject).toBe("Bienvenue !");
      expect(french.html).toContain("Votre séjour");
      expect(french.html).not.toContain("Your stay is booked");
      // A block the Account didn't write in French reaches them in English.
      expect(french.html).toContain("We're glad you're here.");
      expect((await sent(place, made.key, "fr-CA")).subject).toBe("Bienvenue !");
      for (const english of [await sent(place, made.key), await sent(place, made.key, "es")]) {
        expect(english.subject).toBe("Welcome aboard!");
        expect(english.html).toContain("Your stay is booked");
      }

      // A Workspace made afterwards gets them too.
      const harbor = await sibling(maple, "Harbor Lodge");
      await api.jobsDone();
      expect((await sent(harbor, made.key, "fr")).html).toContain("Votre séjour");
    });

    test("a revision that changes only the English keeps the other languages; a language removed leaves the copies", async () => {
      const { maple, admin, base, accountId } = await account();
      const made = await bookingConfirmed(admin, base);
      const texts = `${base}/${made.id}/texts`;
      await expectStatus(admin.put(`${texts}/subject/fr`, { value: "Bienvenue !" }), 200);
      await expectStatus(admin.put(`${texts}/${TITLE}/fr`, { value: "Votre séjour" }), 200);
      await publish(admin, base, made.id);
      const place = { owner: maple.owner, sendKey: await maple.sdkKey() };

      await expectStatus(admin.put(`${texts}/${TITLE}`, { value: "See you soon" }), 200);
      await publish(admin, base, made.id);
      const french = await sent(place, made.key, "fr");
      expect(french.subject).toBe("Bienvenue !");
      expect(french.html).toContain("Votre séjour");
      expect((await sent(place, made.key)).html).toContain("See you soon");
      expect(await draftsOf(place.owner, made.key)).toMatchObject({
        [`templates/${made.key}/slots/${TITLE}/en-US`]: "See you soon",
        [`templates/${made.key}/slots/${TITLE}/fr`]: "Votre séjour",
        [`templates/${made.key}/slots/subject/fr`]: "Bienvenue !",
      });

      // The Account removes French: at its next publish the copies are in English alone again.
      await expectStatus(admin.delete(`${base}/${made.id}/languages/fr`), 204);
      await publish(admin, base, made.id);
      const { published } = await stored(accountId, made.id);
      expect(await draftsOf(place.owner, made.key)).toEqual(englishPaths(made.key, published!));
      expect((await templateIn(place.owner, made.key)).common).toMatchObject({ languages: [] });
      expect((await sent(place, made.key, "fr")).subject).toBe("Welcome aboard!");
    });

    test("an own version gets the Account's Locked text in every language, and loses what it had there", async () => {
      const { maple, admin, base } = await account();
      const harbor = await sibling(maple, "Harbor Lodge");
      const made = await bookingConfirmed(admin, base);
      await publish(admin, base, made.id);
      const slot = (name: string, locale: string) =>
        `/v1/templates/${made.key}/slots/${name}/${locale}`;
      const publishEmail = async () =>
        (
          (await expectStatus(
            harbor.owner.post("/v1/publish", { only: { templates: [made.key] } }),
            201,
          )) as { version: number }
        ).version;

      // Before anything is locked, Harbor makes the email its own, with a footer in three
      // languages and a French title.
      for (const [name, locale, value] of [
        [TITLE, "en-US", "Harbor says hello"],
        [TITLE, "fr", "Harbor dit bonjour"],
        [FOOTER, "en-US", "<p>Harbor's own footer</p>"],
        [FOOTER, "fr", "<p>Le pied de page de Harbor</p>"],
        [FOOTER, "de", "<p>Harbors Fußzeile</p>"],
      ] as const) {
        await expectStatus(harbor.owner.put(slot(name, locale), { value }), 200);
      }
      const ownFooter = await publishEmail();
      expect((await sent(harbor, made.key, "de")).html).toContain("Harbors Fußzeile");

      // The Account locks its footer, and writes it and the title in French.
      const texts = `${base}/${made.id}/texts`;
      await expectStatus(admin.put(`${base}/${made.id}/locks/el_footer`, {}), 200);
      await expectStatus(admin.put(`${texts}/${FOOTER}`, { value: "<p>© Elevated</p>" }), 200);
      await expectStatus(
        admin.put(`${texts}/${FOOTER}/fr`, { value: "<p>© Elevated, tous droits réservés</p>" }),
        200,
      );
      await expectStatus(admin.put(`${texts}/${TITLE}/fr`, { value: "Votre séjour" }), 200);
      await publish(admin, base, made.id);

      // Still Harbor's own version. Its Locked footer is the Account's in each language the
      // Account wrote, and in no other: the German went. Its title is Harbor's, French too.
      expect((await templateIn(harbor.owner, made.key)).common).toMatchObject({
        mode: "own",
        updated: true,
        locked: ["el_footer"],
        languages: ["fr"],
      });
      const drafts = await draftsOf(harbor.owner, made.key);
      const at = (name: string, locale: string) =>
        drafts[`templates/${made.key}/slots/${name}/${locale}`];
      expect(at(FOOTER, "en-US")).toBe("<p>© Elevated</p>");
      expect(at(FOOTER, "fr")).toBe("<p>© Elevated, tous droits réservés</p>");
      expect(at(FOOTER, "de")).toBeUndefined();
      expect(at(TITLE, "en-US")).toBe("Harbor says hello");
      expect(at(TITLE, "fr")).toBe("Harbor dit bonjour");

      // Live at Harbor's next publish: a French reader gets the Account's French footer, a
      // German one its English, beside Harbor's own title.
      await publishEmail();
      const french = await sent(harbor, made.key, "fr");
      expect(french.html).toContain("© Elevated, tous droits réservés");
      expect(french.html).toContain("Harbor dit bonjour");
      expect(french.html).not.toContain("Le pied de page de Harbor");
      const german = await sent(harbor, made.key, "de");
      expect(german.html).toContain("<p>© Elevated</p>");
      expect(german.html).not.toContain("Harbors Fußzeile");

      // A Locked block's text is no Workspace's to write, in any language.
      for (const locale of ["en-US", "fr", "de"]) {
        expect(
          await expectStatus(harbor.owner.put(slot(FOOTER, locale), { value: "<p>Ours</p>" }), 409),
        ).toMatchObject({ error: { code: "locked" } });
      }

      // A next revision that changes only the Account's English leaves its French where it is.
      await expectStatus(
        admin.put(`${texts}/${FOOTER}`, { value: "<p>© Elevated Living</p>" }),
        200,
      );
      await publish(admin, base, made.id);
      const next = await draftsOf(harbor.owner, made.key);
      expect(next[`templates/${made.key}/slots/${FOOTER}/en-US`]).toBe("<p>© Elevated Living</p>");
      expect(next[`templates/${made.key}/slots/${FOOTER}/fr`]).toBe(
        "<p>© Elevated, tous droits réservés</p>",
      );
      expect(next[`templates/${made.key}/slots/${TITLE}/fr`]).toBe("Harbor dit bonjour");

      // Going back to the Version with Harbor's footers keeps the Account's in every language:
      // a Locked block is taken from the Account's revision whenever the email is published.
      await expectStatus(
        harbor.owner.post(`/v1/versions/${String(ownFooter)}/rollback`, {
          only: { templates: [made.key] },
        }),
        201,
      );
      expect((await sent(harbor, made.key, "fr")).html).toContain("tous droits réservés");
      const back = await sent(harbor, made.key, "de");
      expect(back.html).toContain("<p>© Elevated Living</p>");
      expect(back.html).not.toContain("Harbors Fußzeile");
    });

    test("Use theirs makes the copy the Account's in every language: the Workspace's own German goes", async () => {
      const { maple, admin, base, accountId } = await account();
      const harbor = await sibling(maple, "Harbor Lodge");
      const made = await bookingConfirmed(admin, base);
      await publish(admin, base, made.id);
      const title = (locale: string) => `templates/${made.key}/slots/${TITLE}/${locale}`;

      // Harbor writes the title in German, through the API: its own version from then on.
      await expectStatus(
        harbor.owner.put(`/v1/${title("de")}`, { value: "Harbor auf Deutsch" }),
        200,
      );
      await expectStatus(
        harbor.owner.post("/v1/publish", { only: { templates: [made.key] } }),
        201,
      );
      expect((await sent(harbor, made.key, "de")).html).toContain("Harbor auf Deutsch");

      // The Account writes it in French. An own version keeps what it has.
      await expectStatus(
        admin.put(`${base}/${made.id}/texts/${TITLE}/fr`, { value: "Votre séjour" }),
        200,
      );
      await publish(admin, base, made.id);
      const own = await draftsOf(harbor.owner, made.key);
      expect(own[title("de")]).toBe("Harbor auf Deutsch");
      expect(own[title("fr")]).toBeUndefined();
      expect((await templateIn(harbor.owner, made.key)).common).toMatchObject({
        mode: "own",
        updated: true,
        languages: ["fr"],
      });

      const used = (await expectStatus(
        harbor.owner.post(`/v1/templates/${made.key}/common/use`),
        200,
      )) as Template;
      expect(used.common).toMatchObject({ mode: "common", updated: false, languages: ["fr"] });
      const { published } = await stored(accountId, made.id);
      expect(await draftsOf(harbor.owner, made.key)).toEqual({
        ...englishPaths(made.key, published!),
        [title("fr")]: "Votre séjour",
      });
      expect((await sent(harbor, made.key, "fr")).html).toContain("Votre séjour");
      const german = await sent(harbor, made.key, "de");
      expect(german.html).toContain("Your stay is booked");
      expect(german.html).not.toContain("Harbor auf Deutsch");
    });
  });
});
