import type { Bundle, VersionCheck } from "@livery/contract";
import { loadBundle, renderEmail } from "@livery/render";
import { Parser } from "htmlparser2";
import { inboxPreview } from "./inbox.ts";
import { badAddressMessage, isUnsafeAddress, linkNamed } from "./addresses.ts";
import {
  NO_PREVIEW_TEXT,
  SHOUTING_SUBJECT,
  shouts,
  spamFindings,
  spamMessage,
  subjectLengthFinding,
  type LinkOutcome,
} from "./ready.ts";

/**
 * Gmail shows about 102 KB of an email's HTML and hides the rest behind "View entire message".
 * Over it, the email still publishes, with a warning that Gmail will cut it off: every other mail
 * app shows it whole, and nothing that sends it has a limit anywhere near (ADR 0094).
 */
export const GMAIL_CLIPS_AT_BYTES = 102_000;

/**
 * Over this, the email publishes with a warning: real payloads (longer names, more rows in a
 * list) make it bigger than the sample does, so an email this close can tip over Gmail's limit.
 */
export const NEAR_CLIPPING_BYTES = 85_000;

export interface CheckOptions {
  /**
   * Where Livery hosts uploaded images (`ImageStore.hostedAt`). URLs under it pass the URL check
   * whatever their scheme: in production it's https already, and the dev API serves uploads over
   * http://localhost, which would otherwise fail every preview that shows one.
   */
  ownImageHost?: string;
  /**
   * Whether the image at `url` has see-through parts (`imageHasTransparency` on its bytes), for
   * the `transparent_image` check. False for an image it can't or won't read; left out, nothing is
   * read and the check finds nothing (docs/adr/0050).
   */
  transparentImage?: (url: string) => Promise<boolean>;
  /**
   * What the page of `url` (an https link a Body design shows) answers, for the `links` check.
   * Left out, no link is checked (docs/adr/0058).
   */
  checkLink?: (url: string) => Promise<LinkOutcome>;
  /**
   * A look at drafts still being written (a preview, a test send), not a publish or its checks:
   * what only says an email isn't finished (`starter_text`, a Starter's instruction text nobody
   * replaced) is left out, so a new email shows before anyone has written it.
   */
  unfinished?: boolean;
  /**
   * A test send's compile, and the preview that shows what it would send (docs/adr/0092): errors
   * that only hold a publish back are returned among the checks instead of thrown, wherever the
   * email can still be made (`canSendTest`).
   */
  problemsReturned?: boolean;
}

/** What a check found in one email, before it is tied to a Template and locale. */
type Finding = Omit<VersionCheck, "template" | "locale">;

/**
 * Renders every Template × locale of a candidate bundle with the Template's sample payload and
 * strict variables, through the same render module the SDK uses, then checks each rendered
 * email: size, image and link URLs, and alt text. Rendering with real data means the checks see
 * the URLs and sizes recipients get, not the Liquid placeholders.
 */
export async function checkBundle(
  bundle: Bundle,
  samples: ReadonlyMap<string, Record<string, unknown>>,
  options: CheckOptions = {},
): Promise<VersionCheck[]> {
  const loaded = loadBundle(bundle);
  const checks: VersionCheck[] = checkSender(bundle.default.theme);
  for (const [template, { locales }] of Object.entries(bundle.default.templates)) {
    for (const locale of Object.keys(locales)) {
      const at = { template, locale };
      const where = `${template} (${locale})`;
      let html: string;
      let subject: string;
      try {
        ({ html, subject } = await renderEmail(
          loaded,
          { template, locale, data: samples.get(template) ?? {} },
          { strictVariables: true },
        ));
      } catch (error) {
        checks.push({
          check: "render",
          level: "error",
          ...at,
          message: `${where} can't be made with its fields' examples: ${message(error)}`,
        });
        continue;
      }
      for (const finding of [...checkHtml(html, options), ...checkLines(subject, html)]) {
        checks.push({ ...finding, ...at, message: `${where}: ${finding.message}` });
      }
    }
  }
  return checks;
}

/**
 * What inboxes and spam filters make of a rendered email's own lines (spec #50, "Ready to
 * send?"): a subject inboxes cut, no preview text, and a subject in capitals or with what spam
 * filters look for. All warnings.
 */
function checkLines(subject: string, html: string): Finding[] {
  const findings: Finding[] = [];
  const long = subjectLengthFinding(subject);
  if (long) findings.push({ check: "subject_length", level: "warning", message: long });
  if (inboxPreview(subject, html).previewText === "") {
    findings.push({ check: "preview_text", level: "warning", message: NO_PREVIEW_TEXT });
  }
  if (shouts(subject)) {
    findings.push({ check: "spam_words", level: "warning", message: SHOUTING_SUBJECT });
  }
  const spam = spamFindings(subject);
  if (spam.length > 0) {
    findings.push({ check: "spam_words", level: "warning", message: spamMessage("subject", spam) });
  }
  return findings;
}

/** One rendered email's HTML → size, URL and alt-text findings. */
function checkHtml(html: string, options: CheckOptions): Finding[] {
  const findings: Finding[] = [];
  const bytes = Buffer.byteLength(html, "utf8");
  if (bytes > GMAIL_CLIPS_AT_BYTES) {
    findings.push({
      check: "size",
      level: "warning",
      message: `Gmail will cut this email off: it is ${kilobytes(bytes)}, and Gmail shows about ${kilobytes(GMAIL_CLIPS_AT_BYTES)} of an email and hides the rest behind "View entire message". Remove some blocks or split it into two emails`,
    });
  } else if (bytes > NEAR_CLIPPING_BYTES) {
    findings.push({
      check: "size",
      level: "warning",
      message: `the email is long (${kilobytes(bytes)}): Gmail cuts emails off at about ${kilobytes(GMAIL_CLIPS_AT_BYTES)}, so with fields longer than their examples it can hide the end behind "View entire message"`,
    });
  }

  // One address can be in the email more than once (a background image is in CSS, an attribute
  // and VML): each problem is said once.
  const said = new Set<string>();
  for (const finding of checkMarkup(html, options)) {
    const key = `${finding.check}:${finding.level}:${finding.message}`;
    if (said.has(key)) continue;
    said.add(key);
    findings.push(finding);
  }
  return findings;
}

/**
 * Every URL a recipient's mail app may load or follow, and images without alt text: `src` and `srcset`
 * of images and `<source>`, video posters, links, `background` attributes, CSS `url()` in `style`
 * attributes and `<style>`, `@import` and stylesheets, and Outlook's VML images inside
 * conditional comments (which the parser reports as comments, so their content is parsed the
 * same way).
 */
function checkMarkup(
  html: string,
  { ownImageHost }: Pick<CheckOptions, "ownImageHost">,
): Finding[] {
  const findings: Finding[] = [];
  const refused = (value: string | undefined, schemes: ReadonlySet<string>): value is string => {
    if (value === undefined) return false;
    if (ownImageHost !== undefined && value.trim().startsWith(`${ownImageHost}/`)) return false;
    const address = value.trim();
    return !(URL.canParse(address) && schemes.has(new URL(address).protocol));
  };
  const url = (what: string, value: string | undefined) => {
    if (!refused(value, IMAGE_SCHEMES)) return;
    findings.push({
      check: "urls",
      level: "error",
      ...(isUnsafeAddress(value, "image") && { unsafe: true }),
      message: badAddressMessage(what, "image", value),
    });
  };
  let inStyle = false;
  /** A link whose address is refused, open until its `</a>`: its words name it. */
  let link: { href: string; words: string } | undefined;
  const closeLink = () => {
    if (!link) return;
    const words = link.words.replace(/\s+/g, " ").trim();
    findings.push({
      check: "urls",
      level: "error",
      ...(isUnsafeAddress(link.href, "link") && { unsafe: true }),
      message: badAddressMessage(linkNamed(words), "link", link.href),
    });
    link = undefined;
  };
  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === "style") inStyle = true;
      if (name === "img") {
        url("an image", attributes.src);
        if (attributes.alt === undefined) {
          findings.push({
            check: "alt_text",
            level: "warning",
            message: `an image has no description (${attributes.src ?? "it has no address either"}): write what it shows, for people who can't see images`,
          });
        }
      }
      if (name === "img" || name === "source") {
        for (const candidate of srcsetUrls(attributes.srcset)) url("an image", candidate);
      }
      if (VML_IMAGES.has(name)) {
        // A fill is what Outlook draws a section's background image with.
        url(name === "v:fill" ? "a background image" : "an image", attributes.src);
      }
      if (name === "video") url("a video's image", attributes.poster);
      if (name === "a" || name === "area") {
        closeLink();
        if (refused(attributes.href, LINK_SCHEMES)) link = { href: attributes.href, words: "" };
        if (name === "area") closeLink();
      }
      if (name === "link" && /\bstylesheet\b/i.test(attributes.rel ?? "")) {
        url("a stylesheet", attributes.href);
      }
      if (attributes.background !== undefined) {
        url("a background image", attributes.background);
      }
      for (const candidate of cssUrls(attributes.style)) {
        url("a background image", candidate);
      }
    },
    ontext(text) {
      if (link) link.words += text;
      if (!inStyle) return;
      for (const candidate of cssImports(text)) url("a stylesheet", candidate);
      for (const candidate of cssUrls(text)) url("a background image", candidate);
    },
    onclosetag(name) {
      if (name === "style") inStyle = false;
      if (name === "a") closeLink();
    },
    oncomment(comment) {
      const conditional = /^\[if [^\]]*\]>([\s\S]*?)<!\[endif\]$/i.exec(comment.trim());
      if (conditional) findings.push(...checkMarkup(conditional[1]!, { ownImageHost }));
    },
  });
  parser.end(html);
  closeLink();
  return findings;
}

/** Outlook's VML elements that load an image from `src`. */
const VML_IMAGES: ReadonlySet<string> = new Set(["v:image", "v:fill", "v:imagedata", "v:stroke"]);

/**
 * The URLs of a `srcset`, parsed as the HTML spec does: a URL runs to the next whitespace (so it
 * may contain commas, as CDN URLs like `w_100,h_100` do), loses trailing commas, and is followed
 * by an optional descriptor up to the next comma.
 */
function srcsetUrls(srcset: string | undefined): string[] {
  if (srcset === undefined) return [];
  const urls: string[] = [];
  let at = 0;
  while (at < srcset.length) {
    while (at < srcset.length && /[\s,]/.test(srcset[at]!)) at++;
    const start = at;
    while (at < srcset.length && !/\s/.test(srcset[at]!)) at++;
    let candidate = srcset.slice(start, at);
    const endsCandidate = candidate.endsWith(",");
    candidate = candidate.replace(/,+$/, "");
    if (candidate !== "") urls.push(candidate);
    if (!endsCandidate) {
      while (at < srcset.length && srcset[at] !== ",") at++;
    }
  }
  return urls;
}

/** The URLs of CSS `@import "..."` rules written without `url()`. */
function cssImports(css: string): string[] {
  return [...css.matchAll(/@import\s+(['"])(.*?)\1/gi)].map((match) => match[2]!);
}

/** The URLs in CSS `url(...)` references. */
function cssUrls(css: string | undefined): string[] {
  if (css === undefined) return [];
  return [...css.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)].map((match) => match[2]!);
}

/** A plain `local@domain.tld` address: no display name, spaces, angle brackets or line breaks. */
const EMAIL_ADDRESS = /^[^\s@<>()[\]",;:\\]+@[^\s@<>()[\]",;:\\]+\.[^\s@<>()[\]",;:\\]+$/;

/**
 * The resolved Theme's sender fields, which every send uses: addresses must be
 * plain email addresses and the name one line, or every send would fail at the adapter (or
 * carry injected headers) with no fallback.
 */
function checkSender(theme: Readonly<Record<string, string>>): Finding[] {
  const findings: Finding[] = [];
  const problem = (text: string) =>
    findings.push({ check: "sender", level: "error", message: text });
  const { senderName = "", senderAddress = "", replyTo = "" } = theme;
  if (hasControlCharacter(senderName)) {
    problem("the sender name (senderName) can't have line breaks in it");
  }
  for (const [field, words, value] of [
    ["senderAddress", "sender address", senderAddress],
    ["replyTo", "reply-to address", replyTo],
  ] as const) {
    if (value !== "" && !EMAIL_ADDRESS.test(value)) {
      problem(`the ${words} (${field}) ${JSON.stringify(value)} isn't an email address`);
    }
  }
  return findings;
}

/** Line breaks and other control characters (U+0000 to U+001F, and DEL). */
function hasControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

const IMAGE_SCHEMES: ReadonlySet<string> = new Set(["https:"]);
const LINK_SCHEMES: ReadonlySet<string> = new Set(["https:", "mailto:", "tel:"]);

/** A size in bytes as people say it: "123 KB". */
function kilobytes(bytes: number): string {
  return `${String(Math.round(bytes / 1000))} KB`;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
