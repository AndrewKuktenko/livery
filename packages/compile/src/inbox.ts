/**
 * The email as a row in a phone's inbox list (spec #50, "Inbox preview"): what phones show of its
 * subject and preview line, and plain-word warnings where they cut it. It reads the rendered HTML
 * as inboxes do: the preview line is the body's text from the top, the hidden preview text first.
 */
import type { InboxPreview, InboxWarning } from "@livery/contract";
import { Parser } from "htmlparser2";

/**
 * About how many characters of a subject a phone's inbox shows on its one line: iPhone Mail and
 * the Gmail and Outlook apps cut at 35 to 45 in a phone held upright.
 */
export const PHONE_SUBJECT_CHARACTERS = 40;

/** About how many characters of the preview line a phone shows: two lines, as iPhone Mail does. */
export const PHONE_PREVIEW_CHARACTERS = 90;

/** What inboxes leave out of the preview line: the head, and what's never shown as text. */
const SKIPPED_TAGS: ReadonlySet<string> = new Set(["head", "style", "script", "title", "noscript"]);

/** Tags inside a line of text: no space around them, as `<b>Ada</b>'s` reads "Ada's". */
const INLINE_TAGS: ReadonlySet<string> = new Set([
  "a",
  "abbr",
  "b",
  "code",
  "em",
  "font",
  "i",
  "mark",
  "s",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "u",
]);

/** Characters Layouts pad the preview text with so inboxes show nothing after it. */
const INVISIBLE = /\u034F|[\u00AD\u180E\u200B-\u200D\u2060\uFEFF]/g;

/** The words of `text` as one line: invisible characters out, runs of spaces as one. */
function oneLine(text: string): string {
  return text.replaceAll(INVISIBLE, "").replaceAll(/\s+/g, " ").trim();
}

/** `text` cut after `max` characters with "…", as a phone cuts it; as it is when it fits. */
function cut(text: string, max: number): string {
  const characters = Array.from(text);
  if (characters.length <= max) return text;
  return `${characters.slice(0, max).join("").trimEnd()}…`;
}

/**
 * The preview text (the first hidden element at the top of the body, MJML's `<mj-preview>`) and
 * the body's text from the top, hidden parts included, as inboxes read it.
 */
function inboxText(html: string): { previewText: string; bodyText: string } {
  const body: string[] = [];
  const preview: string[] = [];
  const open: string[] = [];
  let skipping = 0;
  // The open element depth of the hidden preview text, while inside it.
  let previewDepth: number | undefined;
  // Past the top of the body: the email's words or its preview text came already.
  let pastTop = false;
  const parser = new Parser(
    {
      onopentag(name, attributes) {
        const tag = name.toLowerCase();
        open.push(tag);
        if (SKIPPED_TAGS.has(tag)) skipping += 1;
        if (skipping > 0) return;
        if (!INLINE_TAGS.has(tag)) body.push(" ");
        const hidden = /display\s*:\s*none/i.test(attributes.style ?? "");
        if (hidden && !pastTop && previewDepth === undefined) previewDepth = open.length;
      },
      ontext(text) {
        if (skipping > 0) return;
        body.push(text);
        if (previewDepth !== undefined) preview.push(text);
        else if (oneLine(text) !== "") pastTop = true;
      },
      onclosetag(name) {
        const tag = name.toLowerCase();
        if (previewDepth === open.length) {
          previewDepth = undefined;
          pastTop = true;
        }
        open.pop();
        if (SKIPPED_TAGS.has(tag)) skipping = Math.max(0, skipping - 1);
        else if (skipping === 0 && !INLINE_TAGS.has(tag)) body.push(" ");
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();
  return { previewText: oneLine(preview.join("")), bodyText: oneLine(body.join("")) };
}

/** The rendered email (its subject and HTML) as a phone's inbox lists it. */
export function inboxPreview(subject: string, html: string): InboxPreview {
  const { previewText, bodyText } = inboxText(html);
  const warnings: InboxWarning[] = [];
  const line = oneLine(subject);
  const phoneSubject = cut(line, PHONE_SUBJECT_CHARACTERS);
  if (phoneSubject !== line) {
    warnings.push({
      warning: "subject_cut",
      message: `Phones show about ${PHONE_SUBJECT_CHARACTERS} characters of a subject, so this one reads "${phoneSubject}". Put the words that matter first, or make it shorter.`,
    });
  }
  const previewLength = Array.from(previewText).length;
  if (previewText === "") {
    warnings.push({
      warning: "preview_text_empty",
      message:
        "This email has no preview text, so inboxes show its first words instead. Add preview text to choose what they show.",
    });
  } else if (previewLength > PHONE_PREVIEW_CHARACTERS) {
    warnings.push({
      warning: "preview_text_cut",
      message: `Phones show about ${PHONE_PREVIEW_CHARACTERS} characters of preview text, and this email's has ${previewLength}, so its end is cut. Make it shorter.`,
    });
  }
  return {
    previewText,
    phoneSubject,
    phonePreviewLine: cut(bodyText, PHONE_PREVIEW_CHARACTERS),
    warnings,
  };
}
