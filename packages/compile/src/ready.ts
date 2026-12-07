/**
 * The checks "Ready to send?" adds to a publish (spec #50, docs/adr/0058): broken links in a Body
 * design, a long subject, no preview text, what spam filters look for, and a Starter's
 * instruction text nobody replaced. Only the link check
 * reaches outside: `CheckOptions.checkLink` answers for each link, and compile turns its answer
 * into a check (an error for a page that isn't there, a warning otherwise).
 */
import {
  elementSlotName,
  elementSlotPropOf,
  walkElements,
  type BodyDesign,
} from "@livery/contract";
import { Parser } from "htmlparser2";
import { linkNamed } from "./addresses.ts";
import { designUrls } from "./design.ts";

/** What a link's page answered, from `CheckOptions.checkLink`. */
export type LinkOutcome =
  | { kind: "ok" }
  /** 404 or 410: the page isn't there. */
  | { kind: "missing"; status: number }
  /** A 5xx: the site is failing, perhaps for a moment. */
  | { kind: "failing"; status: number }
  | { kind: "unreachable"; reason: "dns" | "timeout" | "not_public" | "redirects" | "network" };

/** One link a design shows, and its block. */
export interface DesignLink {
  element: string;
  url: string;
  /** What a person clicks, in words: a text link's words, a button's label; none for an image. */
  text?: string;
}

/**
 * The links a design's emails follow that can be checked before they're sent: a button's URL,
 * where an image, logo or social icon links, and each `<a href>` in a text or HTML block (from
 * `texts`, its Element Slots in one locale), in block order. Only absolute https links written
 * as plain text count: a link with Liquid is the payload's (a recipient's own booking page), and
 * mailto:, tel: and placeholder addresses (example.com, `.example`) aren't pages to fetch. Each
 * link is listed once per block.
 */
export function designLinks(
  design: BodyDesign,
  texts: Readonly<Record<string, string>>,
): DesignLink[] {
  return linksWhere(design, texts, checkable);
}

/**
 * The links a design's emails follow that still go to a placeholder address (example.com, a
 * `.example` name), as a starter or a template wrote them: a person would land nowhere useful.
 */
export function placeholderLinks(
  design: BodyDesign,
  texts: Readonly<Record<string, string>>,
): DesignLink[] {
  return linksWhere(design, texts, (url) => {
    if (/\{[{%]/.test(url) || !URL.canParse(url)) return false;
    const { protocol, hostname } = new URL(url);
    return (protocol === "https:" || protocol === "http:") && isPlaceholderHost(hostname);
  });
}

/** The links of a design that `keep` keeps, once per block, in block order. */
function linksWhere(
  design: BodyDesign,
  texts: Readonly<Record<string, string>>,
  keep: (url: string) => boolean,
): DesignLink[] {
  const byElement = new Map<string, { href: string; text?: string }[]>();
  for (const url of designUrls(design)) {
    if (url.kind !== "URL" && url.kind !== "link URL") continue;
    const found = byElement.get(url.element) ?? [];
    // A button's URL is its label's: the words a person clicks.
    const label = url.kind === "URL" ? texts[elementSlotName(url.element, "label")] : undefined;
    const text = label === undefined ? "" : wordsOf(label).replace(/\s+/g, " ").trim();
    found.push({ href: url.source, ...(text && { text }) });
    byElement.set(url.element, found);
  }
  const links: DesignLink[] = [];
  walkElements(design.elements, (element) => {
    const urls = [...(byElement.get(element.id) ?? [])];
    const prop = elementSlotPropOf(element.type);
    if (prop === "text" || prop === "html") {
      urls.push(...anchors(texts[elementSlotName(element.id, prop)] ?? ""));
    }
    const seen = new Set<string>();
    for (const { href, text } of urls) {
      const url = href.trim();
      const identity = `${url}\n${text ?? ""}`;
      if (!keep(url) || seen.has(identity)) continue;
      seen.add(identity);
      links.push({ element: element.id, url, ...(text && { text }) });
    }
  });
  return links;
}

/** Every `<a href>` in `html`, with its words. */
function anchors(html: string): { href: string; text?: string }[] {
  const found: { href: string; text: string }[] = [];
  let open: { href: string; text: string } | undefined;
  const parser = new Parser(
    {
      onopentag(name, attributes) {
        if (name !== "a" || attributes.href === undefined) return;
        open = { href: attributes.href, text: "" };
        found.push(open);
      },
      ontext(text) {
        if (open) open.text += text;
      },
      onclosetag(name) {
        if (name === "a") open = undefined;
      },
    },
    { decodeEntities: true, lowerCaseTags: true },
  );
  parser.end(html);
  return found.map(({ href, text }) => {
    const words = text.replace(/\s+/g, " ").trim();
    return words ? { href, text: words } : { href };
  });
}

/** Whether a link is one to fetch: absolute https, no Liquid, not a placeholder address. */
function checkable(url: string): boolean {
  if (/\{[{%]/.test(url) || !URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" && !isPlaceholderHost(hostname);
}

/** The names RFC 2606 keeps for examples: example.com, .net and .org, and the `.example` TLD. */
function isPlaceholderHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return /(^|\.)example\.(com|net|org)$/.test(host) || /(^|\.)example$/.test(host);
}

/** What the `links` check says of a link to a placeholder address, after the email's name. */
export function placeholderLinkMessage(url: string, text?: string): string {
  const host = URL.canParse(url) ? new URL(url).hostname : url;
  return `${linkNamed(text)} still goes to ${host}, a placeholder address (${url}): link it to your own page`;
}

/**
 * What the `links` check says of one link's answer, after the email's name; none when it's fine.
 * The address is in brackets, where the editor reads it to open that link.
 */
export function linkFinding(
  url: string,
  outcome: LinkOutcome,
  text?: string,
): { level: "error" | "warning"; message: string } | undefined {
  const link = linkNamed(text);
  if (outcome.kind === "missing") {
    return {
      level: "error",
      message: `${link} goes to a page that isn't there (${url}): fix the link or remove it`,
    };
  }
  if (outcome.kind === "failing") {
    return {
      level: "warning",
      message: `${link} goes to a site that isn't working right now (${url}): open it to check it works`,
    };
  }
  if (outcome.kind === "unreachable") {
    return { level: "warning", message: `${link} ${UNREACHABLE[outcome.reason](url)}` };
  }
  return undefined;
}

/** What follows the link's name, for each reason its page couldn't be opened. */
const UNREACHABLE: Record<
  Extract<LinkOutcome, { kind: "unreachable" }>["reason"],
  (url: string) => string
> = {
  dns: (url) => `goes to a website that can't be found (${url}): check the address for typos`,
  timeout: (url) => `goes to a page that took too long to open (${url}): open it to check it works`,
  not_public: (url) =>
    `goes to an address only people on your own network can open (${url}): link to a page anyone can open`,
  redirects: (url) =>
    `sends people on through more than 3 other addresses (${url}): link to where it ends up`,
  network: (url) => `goes to a page that couldn't be opened (${url}): open it to check it works`,
};

/**
 * About how many characters of a subject inboxes show on a computer before they cut it (Gmail
 * and Outlook show 60 to 70; phones fewer, which the Inbox preview shows).
 */
export const LONG_SUBJECT_CHARACTERS = 60;

/** What the `subject_length` check says of a rendered subject; none when it fits. */
export function subjectLengthFinding(subject: string): string | undefined {
  const length = Array.from(subject.replaceAll(/\s+/g, " ").trim()).length;
  if (length <= LONG_SUBJECT_CHARACTERS) return undefined;
  return `the subject is ${String(length)} characters: most inboxes show about ${String(LONG_SUBJECT_CHARACTERS)}, and phones fewer, so its end is cut. Put the words that matter first, or make it shorter`;
}

/** What the `preview_text` check says of an email with no preview text. */
export const NO_PREVIEW_TEXT =
  "the email has no preview text, so inboxes show its first words instead: write its preview text to choose what they show";

/**
 * Phrases spam filters score, matched whole and in any case. A short list on purpose: each is
 * rare in a real transactional email, so a match is worth a look and never a false alarm.
 */
const SPAM_PHRASES: readonly string[] = [
  "100% free",
  "100% guaranteed",
  "100% satisfied",
  "act now",
  "cash bonus",
  "click here",
  "double your money",
  "earn money",
  "free gift",
  "free money",
  "get rich",
  "limited time offer",
  "no catch",
  "no obligation",
  "risk-free",
  "risk free",
  "this is not spam",
  "winner",
  "you have been selected",
  "you've been selected",
];

/** Each phrase as a whole-word, any-case pattern. */
const SPAM_PATTERNS = SPAM_PHRASES.map(
  (phrase) =>
    [
      phrase,
      new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(phrase)}(?![\\p{L}\\p{N}])`, "iu"),
    ] as const,
);

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * What in `text` (a subject, or a block's words with their HTML and Liquid taken out) spam
 * filters look for: three or more "!" or "$" in a row, "FREE" in capitals, and `SPAM_PHRASES`.
 * Each in plain words, once.
 */
export function spamFindings(text: string): string[] {
  const found: string[] = [];
  if (/!{3,}/.test(text)) found.push(`"!!!"`);
  if (/\${3,}/.test(text)) found.push(`"$$$"`);
  if (/(^|[^\p{L}])FREE(?!\p{L})/u.test(text)) found.push(`"FREE" in capitals`);
  for (const [phrase, pattern] of SPAM_PATTERNS) {
    if (pattern.test(text)) found.push(`"${phrase}"`);
  }
  return found;
}

/**
 * Whether a subject is in capital letters: at least 8 letters, none of them lower-case. A short
 * one ("RSVP", "OTP") isn't shouting.
 */
export function shouts(subject: string): boolean {
  const letters = subject.replaceAll(/[^\p{L}]/gu, "");
  return (
    Array.from(letters).length >= 8 &&
    letters === letters.toUpperCase() &&
    letters !== letters.toLowerCase()
  );
}

/** A Slot's words as a reader sees them: its HTML tags and Liquid taken out. */
export function wordsOf(source: string): string {
  return source
    .replaceAll(/\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g, " ")
    .replaceAll(/<[^>]*>/g, " ")
    .replaceAll(/&nbsp;/g, " ")
    .replaceAll(/&amp;/g, "&");
}

/** What the `spam_words` check says, for the subject or a block. */
export function spamMessage(where: "subject" | "block", found: readonly string[]): string {
  const list = found.join(", ");
  return where === "subject"
    ? `the subject has ${list}, which spam filters look for: write it as you would to one person`
    : `a block's text has ${list}, which spam filters look for: write it as you would to one person`;
}

/** What the `spam_words` check says of a subject in capitals. */
export const SHOUTING_SUBJECT =
  "the subject is in capital letters, which spam filters look for and reads as shouting: write it in sentence case";

/**
 * The Blank Starter's instruction text, word for word: what a new email says until someone
 * writes their own. An email still saying it isn't ready for anyone's inbox, so each is an error
 * (`starter_text`) until the email is live, and a Suggestion from then on (`DraftTemplate.live`). `preheader` is what Blank's preview text held before it started empty, and is
 * now the field's placeholder in the editor.
 */
export const STARTER_INSTRUCTIONS = {
  subject: "A message from us",
  preheader: "Write the line inboxes show after the subject.",
  text: "Write your message here.",
} as const;

const sameWords = (a: string, b: string) =>
  a.replaceAll(/\s+/g, " ").trim().toLowerCase() === b.toLowerCase();

/**
 * What the `starter_text` check says of a subject, a preview text or a text block's words that
 * are still the Starter's instruction; none when someone wrote their own.
 */
export function starterTextFinding(
  where: keyof typeof STARTER_INSTRUCTIONS,
  source: string,
): string | undefined {
  const instruction = STARTER_INSTRUCTIONS[where];
  if (!sameWords(wordsOf(source), instruction)) return undefined;
  if (where === "subject") {
    return `the subject is still "${instruction}", which every new email starts with: write your own subject`;
  }
  if (where === "preheader") {
    return `the preview text is still the instruction a new email starts with ("${instruction}"): write your own, or clear it`;
  }
  return `a block still says "${instruction}": write your message there, or remove the block`;
}
