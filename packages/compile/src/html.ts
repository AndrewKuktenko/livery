/**
 * The check on an `html` Element's HTML (ADR 0049): it's sent as written, so nothing in it may
 * run. Refused when the Slot is written (the API) and again at publish (compile.ts), for a value
 * stored before.
 */
import { Parser } from "htmlparser2";

/** Elements that run or load active content, or change where the email's links go. */
const REFUSED_TAGS: ReadonlySet<string> = new Set([
  "script",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "base",
  "meta",
]);

/** URL schemes that run code where a mail app (or the browser it opens) follows them. */
const SCRIPT_SCHEME = /^(javascript|vbscript|livescript):/;

/**
 * What in `html` could run something: a `<script>` (or an `<iframe>`, `<object>`, `<embed>`,
 * `<base>`, `<meta>`), an event handler (`onclick`, `onerror`…), a `javascript:` URL in any
 * attribute (entities decoded, spaces and control characters ignored, as browsers do), or CSS
 * `expression()` or `javascript:` in a style. One line per problem; none when it's fine. Liquid
 * stays as it is: what it prints at send is the payload's.
 */
export function htmlProblems(html: string): string[] {
  const problems = new Set<string>();
  let inStyle = false;
  const parser = new Parser(
    {
      onopentag(name, attributes) {
        const tag = name.toLowerCase();
        if (REFUSED_TAGS.has(tag)) problems.add(`<${tag}> isn't allowed in an email's HTML`);
        if (tag === "style") inStyle = true;
        for (const [attribute, value] of Object.entries(attributes)) {
          const lower = attribute.toLowerCase();
          if (lower.startsWith("on")) {
            problems.add(`event handlers such as ${lower} aren't allowed in an email's HTML`);
          }
          // Browsers skip spaces and control characters in a URL's scheme: "java\tscript:".
          const squeezed = squeeze(value);
          if (SCRIPT_SCHEME.test(squeezed)) {
            problems.add(`a ${squeezed.split(":")[0]}: URL (in ${lower}) isn't allowed`);
          }
          if (lower === "style") cssProblems(squeezed, problems);
        }
      },
      ontext(text) {
        if (inStyle) cssProblems(squeeze(text), problems);
      },
      onclosetag(name) {
        if (name.toLowerCase() === "style") inStyle = false;
      },
    },
    { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true },
  );
  parser.end(html);
  // Whatever the parser made of it, a script tag anywhere is one.
  if (/<\s*\/?\s*script\b/i.test(html)) problems.add("<script> isn't allowed in an email's HTML");
  return [...problems];
}

/** `text` lower-cased, without spaces or control characters (code points 0 to 32). */
function squeeze(text: string): string {
  let kept = "";
  for (let at = 0; at < text.length; at++) {
    if (text.charCodeAt(at) > 32) kept += text.charAt(at);
  }
  return kept.toLowerCase();
}

function cssProblems(css: string, problems: Set<string>): void {
  if (css.includes("expression(")) problems.add("CSS expression() isn't allowed");
  if (/(javascript|vbscript):/.test(css)) problems.add("a javascript: URL in CSS isn't allowed");
}

/**
 * What in an `html` Element's HTML some mail apps drop, so the email looks different there
 * than in the preview (spec #50): a `<style>` in the body (Gmail's apps and some webmail ignore
 * it), CSS `position`, flex and grid layouts, `<svg>`, forms, and `<video>` or `<audio>`. One line
 * per kind of thing, in that order; none when every inbox shows it. A publish warns about each
 * (`html_support`) and still sends: some inboxes do show it.
 */
export function htmlUnsupported(html: string): string[] {
  const found = new Set<Unsupported>();
  let inStyle = false;
  const css = (text: string) => {
    if (POSITION.test(text)) found.add("position");
    if (FLEX_OR_GRID.test(text)) found.add("layout");
  };
  const parser = new Parser(
    {
      onopentag(name, attributes) {
        const tag = name.toLowerCase();
        if (tag === "style") {
          inStyle = true;
          found.add("style");
        }
        if (tag === "svg") found.add("svg");
        if (FORM_TAGS.has(tag)) found.add("form");
        if (tag === "video" || tag === "audio") found.add("video");
        if (attributes.style !== undefined) css(attributes.style);
      },
      ontext(text) {
        if (inStyle) css(text);
      },
      onclosetag(name) {
        if (name.toLowerCase() === "style") inStyle = false;
      },
    },
    { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true },
  );
  parser.end(html);
  return UNSUPPORTED.filter(([kind]) => found.has(kind)).map(([, words]) => words);
}

type Unsupported = "style" | "position" | "layout" | "svg" | "form" | "video";

/** Each kind of thing mail apps drop, in the order a publish lists them, in plain words. */
const UNSUPPORTED: readonly (readonly [Unsupported, string])[] = [
  [
    "style",
    'a <style> in the email is dropped by Gmail\'s apps and some webmail: put the styles on each tag (style="…")',
  ],
  [
    "position",
    "CSS position (absolute, fixed, relative…) is ignored by Gmail and Outlook, so things land somewhere else",
  ],
  [
    "layout",
    "flex and grid layouts don't work in Outlook for Windows and some webmail: use a table for side-by-side parts",
  ],
  ["svg", "<svg> images don't show in Gmail or Outlook: use a PNG or JPEG image"],
  [
    "form",
    "forms and their fields (<form>, <input>, <select>, <textarea>, <button>) are removed or don't work in most inboxes: link to a page instead",
  ],
  [
    "video",
    "<video> and <audio> don't play in Gmail or Outlook: link to the video from a picture of it",
  ],
];

const FORM_TAGS: ReadonlySet<string> = new Set(["form", "input", "select", "textarea", "button"]);

/** CSS `position` set to anything but `static`, the default every client keeps. */
const POSITION = /(^|[;{\s])position\s*:\s*(?!static\b)[a-z-]+/i;

/** CSS `display: flex`, `grid`, `inline-flex` or `inline-grid`. */
const FLEX_OR_GRID = /(^|[;{\s])display\s*:\s*(inline-)?(flex|grid)\b/i;
