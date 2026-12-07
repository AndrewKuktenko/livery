import {
  childLists,
  DEFAULT_LOCALE,
  isLanguage,
  languageName as nameOf,
  localeChain,
  walkElements,
  type BodyDesign,
  type CommonContent,
  type Drafts,
  type Element,
  type ResolvedSlots,
  type SavedSection,
  type SectionContent,
} from "@livery/contract";
import {
  hasWords,
  inEnglish,
  withText,
  type DesignerState,
  type ElementTexts,
} from "./designer/model.ts";

/**
 * The languages an email is written in, as the editor says them (docs/adr/0119): by name, never
 * by code. English is the base every other language falls back to, and an email with English
 * alone shows no language at all.
 */

/** A language as people name it: "English", "French", "French (Canada)". */
export function languageName(locale: string): string {
  // The base is "English": its region goes unsaid, as nobody picks it.
  return locale === DEFAULT_LOCALE ? "English" : nameOf(locale);
}

/**
 * Languages offered when adding one, most asked for first. None is written right to left: Livery
 * doesn't lay an email out that way.
 */
export const COMMON_LANGUAGES: readonly string[] = [
  "fr",
  "es",
  "de",
  "it",
  "pt",
  "nl",
  "fr-CA",
  "es-MX",
  "pt-BR",
  "en-GB",
  "pl",
  "sv",
  "da",
  "nb",
  "fi",
  "ja",
  "zh",
  "ko",
];

/** More languages, found by name. */
const MORE_LANGUAGES: readonly string[] = [
  "bg",
  "ca",
  "cs",
  "cy",
  "de-AT",
  "de-CH",
  "el",
  "en-AU",
  "en-CA",
  "en-IE",
  "en-NZ",
  "es-AR",
  "es-CO",
  "et",
  "eu",
  "fr-BE",
  "fr-CH",
  "ga",
  "gl",
  "hi",
  "hr",
  "hu",
  "id",
  "is",
  "it-CH",
  "lt",
  "lv",
  "ms",
  "mt",
  "nl-BE",
  "pt-PT",
  "ro",
  "ru",
  "sk",
  "sl",
  "sr",
  "th",
  "tr",
  "uk",
  "vi",
  "zh-TW",
];

/**
 * Whether a value is a language's code other than the base's: what the address may name, and
 * what text may be written under. The contract's rule, which the API checks a common email's
 * languages with too.
 */
export { isLanguage };

/**
 * The languages to offer for `query` (part of a name, or a code), without those in `has`: the
 * common ones while nothing is typed. A language whose code is what was typed comes first, and a
 * code is offered as itself only when no listed language matches.
 */
export function findLanguages(query: string, has: readonly string[]): string[] {
  const typed = query.trim();
  const needle = typed.toLowerCase();
  const free = (locale: string) => !has.includes(locale) && locale !== DEFAULT_LOCALE;
  if (!needle) return COMMON_LANGUAGES.filter(free);
  const listed = [...COMMON_LANGUAGES, ...MORE_LANGUAGES].filter(
    (locale) =>
      free(locale) &&
      (languageName(locale).toLowerCase().includes(needle) || locale.toLowerCase() === needle),
  );
  if (listed.length === 0) return isLanguage(typed) && free(typed) ? [typed] : [];
  const exact = listed.filter((locale) => locale.toLowerCase() === needle);
  return [...exact, ...listed.filter((locale) => !exact.includes(locale))];
}

/**
 * The languages an email has: English, then each language any of its texts is written in or one
 * of its synced sections is (`also`), and the one open (which may have nothing yet), by name.
 */
export function emailLanguages(
  slots: ResolvedSlots | undefined,
  open: string,
  also: readonly string[] = [],
): string[] {
  const others = new Set([...Object.keys(slots?.locales ?? {}), ...also, open]);
  others.delete(DEFAULT_LOCALE);
  return [
    DEFAULT_LOCALE,
    ...[...others].toSorted((a, b) => languageName(a).localeCompare(languageName(b))),
  ];
}

/**
 * How many of an email's texts still show the English in `locale`: its subject, its preview text
 * where English has one, and each text or button whose English has words to translate. Locked
 * blocks (`locked`) aren't the email's to write, so they don't count.
 */
export function stillInEnglish({
  slots,
  state,
  locale,
  locked = [],
}: {
  slots: ResolvedSlots | undefined;
  state: DesignerState | undefined;
  locale: string;
  locked?: readonly string[];
}): number {
  if (locale === DEFAULT_LOCALE) return 0;
  let count = 0;
  for (const field of ["subject", "preheader"]) {
    for (const candidate of localeChain(locale)) {
      const value = slots?.locales[candidate]?.[field];
      // Its own text in that locale, not what the API resolved for it from further along.
      if (!value || value.locale !== candidate || !value.value) continue;
      if (candidate === DEFAULT_LOCALE && hasWords(value.value)) count += 1;
      break;
    }
  }
  if (state) {
    const skipped = new Set(locked);
    const within = (elements: readonly Element[], inLocked: boolean) => {
      for (const element of elements) {
        const skip = inLocked || skipped.has(element.id);
        if (!skip && inEnglish(element, locale, state.texts)) count += 1;
        for (const list of childLists(element)) within(list, skip);
      }
    };
    within(state.design.elements, false);
  }
  return count;
}

/** A language's own subject and preview text, where it has them, as a Slot's value in it. */
function ownLines(
  locale: string,
  lines: { subject?: string; preheader?: string },
): ResolvedSlots["locales"][string] {
  return Object.fromEntries(
    (["subject", "preheader"] as const).flatMap((slot) => {
      const value = lines[slot];
      return value ? [[slot, { value, source: "workspace" as const, locale }]] : [];
    }),
  );
}

/**
 * A common email's subject and preview text as `emailLanguages` and `stillInEnglish` read an
 * email's (docs/adr/0122): each language the Account wrote any text in, with the two lines it
 * has of its own. The English is the draft's own fields, the others its `translations`.
 */
export function commonSlots(
  content: Pick<CommonContent, "subject" | "preheader" | "translations">,
): ResolvedSlots {
  return {
    locales: {
      [DEFAULT_LOCALE]: ownLines(DEFAULT_LOCALE, content),
      ...Object.fromEntries(
        Object.entries(content.translations ?? {}).map(([locale, lines]) => [
          locale,
          ownLines(locale, lines),
        ]),
      ),
    },
  };
}

/** A common email's Element text as the designer holds it: each Slot's, in every language. */
export function commonTexts(content: Pick<CommonContent, "texts" | "translations">): ElementTexts {
  let all: ElementTexts = {};
  const languages = { [DEFAULT_LOCALE]: { texts: content.texts }, ...content.translations };
  for (const [locale, { texts }] of Object.entries(languages)) {
    for (const [slot, value] of Object.entries(texts)) all = withText(all, slot, locale, value);
  }
  return all;
}

/** "2 texts still in English", or nothing when none is. */
export function stillInEnglishNote(count: number): string | undefined {
  if (count === 0) return undefined;
  return `${String(count)} ${count === 1 ? "text" : "texts"} still in English`;
}

/** The languages some text of `texts` is written in, other than English (a section's, say). */
export function textLocales(texts: DesignerState["texts"]): string[] {
  const found = new Set(Object.values(texts).flatMap((locales) => Object.keys(locales)));
  found.delete(DEFAULT_LOCALE);
  return [...found];
}

/**
 * Why a Workspace's copy of a common email can't take a language of its own (docs/adr/0122):
 * its Account writes the email's languages, once, for every Workspace.
 */
export function accountWritesLanguages(account: string): string {
  return `${account} writes this email's languages.`;
}

/**
 * The Saved sections a design keeps in sync, each with the languages it's written in besides
 * English: the email is sent with them, so they are its languages too.
 */
export function syncedSections(
  design: BodyDesign | null | undefined,
  sections: readonly SavedSection[] | undefined,
): { name: string; locales: string[] }[] {
  const found: { name: string; locales: string[] }[] = [];
  if (!design || !sections) return found;
  walkElements(design.elements, (element) => {
    if (element.type !== "synced") return;
    const section = sections.find((saved) => saved.id === element.sectionId);
    if (section) found.push({ name: section.name, locales: textLocales(section.content.texts) });
  });
  return found;
}

/**
 * The languages besides English the live email has text in: what Send can send it in, as a
 * language written since the last publish goes out in English until the next one. Read from the
 * drafts and what a publish would change in them: a text is live when it's in the drafts and not
 * new there, or when a publish would remove it. The live design's synced sections count as the
 * drafts' do (`syncedSections`).
 */
export function liveLanguages(drafts: Drafts, key: string): string[] {
  const { values, changes } = drafts;
  const live = (path: string): string | undefined =>
    changes.added.includes(path) ? undefined : (changes.values[path]?.before ?? values[path]);
  const found = new Set<string>();
  const texts = `templates/${key}/slots/`;
  for (const path of [...Object.keys(values), ...changes.removed]) {
    if (path.startsWith(texts) && live(path) !== undefined) {
      found.add(path.slice(path.lastIndexOf("/") + 1));
    }
  }
  const design = live(`templates/${key}/body-design`);
  if (design !== undefined) {
    walkElements((JSON.parse(design) as BodyDesign).elements, (element) => {
      if (element.type !== "synced") return;
      const section = live(`sections/${element.sectionId}`);
      if (section === undefined) return;
      for (const locale of textLocales((JSON.parse(section) as SectionContent).texts)) {
        found.add(locale);
      }
    });
  }
  found.delete(DEFAULT_LOCALE);
  return [...found];
}
