/**
 * The words a manager never reads with developer details off (spec #50, #75): developers'
 * names for things, raw code and the API's paths. One list, so the e2e that walks every page
 * (plain-words.spec.ts) and anyone adding a page check against the same words.
 *
 * Case matters where the plain word is also an everyday one: a saved design is a "template",
 * while "Template" is the developers' word for an email.
 */
export const BANNED_WORDS: readonly { pattern: RegExp; why: string }[] = [
  {
    pattern: /\bTemplates?\b/,
    why: 'the developers\' word for an email ("template" is a saved design)',
  },
  { pattern: /\bslots?\b/i, why: "the developers' word for a text" },
  { pattern: /\bLayouts?\b/, why: "the code around every email" },
  { pattern: /\bthemes?\b/i, why: "the developers' word for the Brand" },
  { pattern: /\blevels?\b/i, why: "Groups and Tenants are gone (docs/adr/0069)" },
  { pattern: /\blocales?\b/i, why: 'the editor\'s word is "language", by its name' },
  { pattern: /\bschemas?\b/i, why: "an email's details" },
  { pattern: /\bprefix(es)?\b/i, why: "a key's first characters" },
  { pattern: /\bCLI\b/, why: "a developer key" },
  { pattern: /\bagents?\b/i, why: "AI assistants and scripts" },
  { pattern: /\{\{|\}\}/, why: "a detail shows as its name" },
  { pattern: /\bLiquid\b/i, why: "the template language" },
  { pattern: /\bpayloads?\b/i, why: "the details your app sends" },
  { pattern: /\bSDK\b/, why: "your app" },
  { pattern: /\btenants?\b/i, why: "Groups and Tenants are gone (docs/adr/0069)" },
  { pattern: /\bMJML\b/i, why: "the code around every email" },
  { pattern: /\bJSON\b/, why: "raw data" },
  { pattern: /\bel_[a-z0-9]+/, why: "a block's ID" },
  { pattern: /\/v1\//, why: "an API path" },
  { pattern: /\bin your code\b/i, why: "an email's key" },
  { pattern: /\{\s*\}/, why: "a detail is a chip icon or its words, not a code symbol" },
  { pattern: /\b\d+(\.\d+)?\s?px\b/, why: "sizes have names until someone picks Custom…" },
  { pattern: /sans-serif|\bserif\b/i, why: "a font is its name, not a CSS list" },
  { pattern: /\bweb fonts?\b/i, why: "every font offered is in every inbox" },
];

/** The banned words in `text`, each with the line it's on. */
export function bannedIn(text: string, alsoBanned: readonly string[] = []): string[] {
  const lines = text.split("\n");
  const found: string[] = [];
  for (const line of lines) {
    for (const { pattern, why } of BANNED_WORDS) {
      const match = pattern.exec(line);
      if (match) found.push(`"${match[0]}" (${why}): ${line.trim().slice(0, 160)}`);
    }
    for (const word of alsoBanned) {
      if (line.includes(word))
        found.push(`"${word}" (an email's key): ${line.trim().slice(0, 160)}`);
    }
  }
  return found;
}
