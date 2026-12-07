/**
 * Locale resolution, shared by render (send time), compile (publish) and the editor (which
 * locale a Slot's value comes from). Zod- and Liquid-free, so the SDK and the editor bundle can
 * import it (`@livery/contract/locale`).
 */
/** Every locale chain ends here, and every Slot must have a value in it before it can publish. */
export const DEFAULT_LOCALE = "en-US";

/**
 * The locales to try for a recipient, most specific first: the locale itself, then the same
 * locale with subtags dropped from the right (RFC 4647 lookup), then en-US.
 *
 *   fr-CA → fr → en-US        de → en-US        en-GB → en → en-US        en-US
 *
 * Input is canonicalised first (`fr_ca` → `fr-CA`). A missing or malformed locale gets the
 * default chain rather than an error, so a bad locale header never blocks an email.
 */
export function localeChain(locale?: string): string[] {
  const chain: string[] = [];
  const canonical = canonicalLocale(locale);
  if (canonical) {
    const subtags = canonical.split("-");
    for (let length = subtags.length; length > 0; length--) {
      const candidate = subtags.slice(0, length).join("-");
      if (candidate === DEFAULT_LOCALE) break;
      chain.push(candidate);
    }
  }
  chain.push(DEFAULT_LOCALE);
  return chain;
}

function canonicalLocale(locale: string | undefined): string | undefined {
  if (!locale) return undefined;
  try {
    return Intl.getCanonicalLocales(locale.replaceAll("_", "-"))[0];
  } catch {
    return undefined;
  }
}

let languageNames: Intl.DisplayNames | undefined;

/**
 * A locale as people name it, in English: `fr` → "French", `fr-CA` → "French (Canada)",
 * `en-US` → "English (United States)". What the editor and the Audit log say in a code's place;
 * a code nothing names is given back as it is.
 */
export function languageName(locale: string): string {
  try {
    languageNames ??= new Intl.DisplayNames(["en"], {
      type: "language",
      languageDisplay: "standard",
    });
    return languageNames.of(locale) ?? locale;
  } catch {
    return locale;
  }
}

/** A locale's shape, as the API takes one (`Locale`, slot.ts). */
const CODE = /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|\d{3}))?$/;

/**
 * Whether `value` is a language's code other than the base's: what the editor's address may
 * name, and what text may be written under (the API checks a common email's with it). A code a
 * recipient's locale can resolve to, so not an alias (`fre` is French, which is `fr`: text under
 * `fre` would reach nobody), not one nothing names, and not English again (`en` reads as the
 * base does).
 */
export function isLanguage(value: string | undefined): value is string {
  if (value === undefined || value === DEFAULT_LOCALE || value === "en") return false;
  if (!CODE.test(value)) return false;
  try {
    if (Intl.getCanonicalLocales(value)[0] !== value) return false;
  } catch {
    return false;
  }
  return languageName(value) !== value;
}
