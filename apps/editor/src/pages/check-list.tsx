import { DEFAULT_LOCALE, type VersionCheck } from "@livery/contract";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { templatesQuery } from "../data.ts";
import { useDeveloperDetails } from "../developer-mode.ts";
import { languageName } from "../languages.ts";
import { cn } from "@/lib/utils";
import { templateTitle } from "./template-title.ts";

/**
 * Publish check results, errors first. Errors block publishing; warnings don't. Each email is
 * called by its name, as everywhere else in the editor.
 */
export function CheckList({
  checks,
  className,
  alone,
}: {
  checks: VersionCheck[];
  className?: string;
  /** The one email the list is under (its preview): its own checks go without naming it. */
  alone?: string;
}) {
  // Every list is inside a Workspace's pages, whose emails it names.
  const { workspaceId } = useParams({ strict: false });
  const nameOf = useEmailNames(workspaceId);
  // The message as Livery wrote it, keys and all, is for developers.
  const developer = useDeveloperDetails();
  const sorted = checks
    .filter((check) => developer || !isLeftoverText(check))
    .toSorted((a, b) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1));
  if (sorted.length === 0) return null;
  return (
    <ul className={cn("flex flex-col gap-1 text-sm", className)}>
      {sorted.map((check, index) => (
        <li key={index} className="flex items-start gap-2">
          <span
            className={cn(
              "shrink-0 rounded-sm px-1.5 text-xs leading-5 font-medium",
              check.level === "error"
                ? "bg-destructive/10 text-destructive"
                : "bg-warning/10 text-warning",
            )}
          >
            {check.level === "error" ? "To fix" : "Suggestion"}
          </span>
          <span className="min-w-0 break-words" title={developer ? check.message : undefined}>
            {alone !== undefined && check.template === alone
              ? sentence(inItsLanguage(check, inWords(withoutPrefix(check))))
              : inItsLanguage(check, checkInWords(check, nameOf))}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A warning about a block's text the design doesn't use now (an Element Slot of an Element it no
 * longer has, or has as another type): nothing a manager sees or can do anything about, so it's
 * listed only with developer details on. Saving the design removes such text (body-designs.ts).
 */
function isLeftoverText(check: VersionCheck): boolean {
  return (
    check.check === "slots" &&
    check.level === "warning" &&
    /^Slot "el_[A-Za-z0-9]+\.[a-z]+" of \S+ isn't placed by the Layout/.test(check.message)
  );
}

/**
 * A check's message without the email it starts with ("key (en-US): "). One that goes on about
 * the email ("key doesn't render…") says "It" for it.
 */
export function withoutPrefix(check: VersionCheck): string {
  const message = check.message;
  const key = check.template;
  if (key === undefined || !message.startsWith(key)) return message;
  const rest = message.slice(key.length);
  const after = /^( \([^)]*\))?(: |'s Body design: )/.exec(rest);
  if (after) return rest.slice(after[0].length);
  return `It${rest.replace(/^ \([^)]*\)/, "")}`;
}

/**
 * What's said of a check, with the language it's about before it where that isn't English
 * ("French: a link goes nowhere"), by name (docs/adr/0119). English goes unsaid.
 */
export function inItsLanguage(check: VersionCheck, said: string): string {
  if (!check.locale || check.locale === DEFAULT_LOCALE) return said;
  // Its code, wherever the message carries it ("key (fr): …", "a block (fr) of key"), goes: the
  // name before it says the language.
  return `${languageName(check.locale)}: ${said.replaceAll(` (${check.locale})`, "")}`;
}

/** Words as a sentence: a capital first, and a full stop unless it ends in one or an address. */
export function sentence(words: string): string {
  const said = words.trim();
  const capital = said.charAt(0).toUpperCase() + said.slice(1);
  // "…need to start with https://" ends there: a full stop would read as part of the address.
  return /[.!?]$|:\/\/$/.test(capital) ? capital : `${capital}.`;
}

/** Each email's name by its key: its own name, else its key in words. */
export function useEmailNames(workspaceId: string | undefined): (key: string) => string {
  const templates = useQuery({
    ...templatesQuery(workspaceId ?? ""),
    enabled: workspaceId !== undefined,
  });
  return (key) => {
    const found = templates.data?.templates.find((template) => template.key === key);
    return found?.name ?? templateTitle(key);
  };
}

/**
 * A check's message as the editor says it: in its words (`inWords`), and with the email it's
 * about called by its name (`nameOf`) where the message names its key (`booking.confirmed`,
 * `Template "booking.confirmed"`), without the en-US the editor always edits.
 */
export function checkInWords(check: VersionCheck, nameOf: (key: string) => string): string {
  const message = inWords(check.message);
  const key = check.template;
  if (key === undefined) return message;
  const name = nameOf(key);
  const bare = escapeRegExp(key);
  return message
    .replaceAll(`Template "${key}"`, () => name)
    .replaceAll(
      new RegExp(
        `(?<![\\w.-])${bare}(?![\\w-]|\\.\\w)( \\(${escapeRegExp(DEFAULT_LOCALE)}\\))?`,
        "g",
      ),
      () => name,
    );
}

/** "French", "French and German", "French, German and Spanish". */
function listed(items: readonly string[]): string {
  const last = items.at(-1) ?? "";
  return items.length < 2 ? last : `${items.slice(0, -1).join(", ")} and ${last}`;
}

/**
 * The texts English lacks and the languages that have them, as the editor says it: "The preview
 * text is written in French and not in English. Write the English, or remove the French.", from
 * the Slots a message lists, each with the locales it's written in (`"preheader" (written in
 * fr), "el_a1.text" (written in de, fr)`). The languages go by name, never by code.
 */
function missingEnglish(slots: string): string {
  const found = [...slots.matchAll(/"([^"]+)"(?: \(written in ([^)]+)\))?/g)];
  const words = new Set(
    found.map(([, slot = ""]) =>
      slot === "subject"
        ? "the subject"
        : slot === "preheader"
          ? "the preview text"
          : /^el_[A-Za-z0-9]+\.alt$/.test(slot)
            ? "an image's description"
            : /^el_[A-Za-z0-9]+\./.test(slot)
              ? "a block's text"
              : "a text",
    ),
  );
  const texts = listed(words.size === 0 ? ["a text"] : [...words]);
  const said = `${texts.charAt(0).toUpperCase()}${texts.slice(1)} ${words.size > 1 ? "are" : "is"}`;
  const names = new Set(
    found.flatMap(([, , written]) => written?.split(", ") ?? []).map(languageName),
  );
  // A message that doesn't say which (a publish request's checks from before it did).
  if (names.size === 0) {
    return `${said} written in another language and not in English. Write the English, or remove the other language's text.`;
  }
  const languages = listed([...names].toSorted((a, b) => a.localeCompare(b)));
  return `${said} written in ${languages} and not in English. Write the English, or remove the ${languages}.`;
}

export function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A check's message in the editor's words: an Element Slot's ID (`el_0lkxgl15ry.text`) means
 * nothing to an operator, so it's named as the text of a body design; "isn't placed by the
 * Layout" says what it means, and a missing subject or text says what to write rather than which
 * Slot. The exact message is the tooltip, with developer details on.
 */
export function inWords(message: string): string {
  return message
    .replace(
      // English first (docs/adr/0119): a text another language has and English doesn't.
      /(?:Template "[^"]+"|\S+) has no en-US value for Slot ((?:"[^"]+"(?: \(written in [^)]+\))?(?:, )?)+)\. Every Slot needs one: it is where every locale falls back to\./g,
      (_, slots: string) => missingEnglish(slots),
    )
    .replace(/ has no en-US subject: write its "subject" Slot/g, " has no subject: write one")
    .replace(/ has no en-US body: its Body design has no Elements/g, " has no blocks: add some")
    .replace(
      / has no en-US body: write (its \S+ Slot|one of its Slots [^.]*)/g,
      " has no text: write some",
    )
    .replace(
      /The data doesn't match (\S+)'s schema:/g,
      "The fields' examples don't fit this email:",
    )
    .replace(
      /Slot "[^"]+" \([^)]+\) of (\S+) uses (.+), which its schema doesn't declare/g,
      "$1 uses $2, which aren't among its fields",
    )
    .replace(
      /Element ID "el_[A-Za-z0-9]+" is used twice; each Element needs its own/g,
      "two of its blocks are the same block. Remove the synced section and add it again",
    )
    .replace(/'s Body design:/g, "'s design:")
    .replace(/Element "el_[A-Za-z0-9]+"'s (condition|repeat):/g, "a block:")
    .replace(/ in Element "el_[A-Za-z0-9]+"/g, " in a block")
    .replace(/, or its "[^"]+" Slot/g, "")
    .replace(
      /Slot "el_[A-Za-z0-9]+\.(text|label|alt)" of ([^ ]+) isn't placed by the Layout, so no email shows it/,
      (_, prop: string, key: string) =>
        `${key} keeps the ${prop === "text" ? "text" : prop === "label" ? "button label" : "image description"} of a design it no longer uses. No email shows it; it comes back if the design does`,
    )
    .replace(/Slot "el_[A-Za-z0-9]+\.(text|label|alt|url|src|href)"/g, "the text of a block")
    .replace(/Element "el_[A-Za-z0-9]+"'s HTML \([^)]*\)/g, "an HTML block")
    .replace(/the logo \(Element "el_[A-Za-z0-9]+"\)/g, "the logo")
    .replace(/an image \(Element "el_[A-Za-z0-9]+"\)/g, "an image")
    .replace(/isn't placed by the Layout/g, "isn't used in the email")
    .replace(/ \(Element "el_[A-Za-z0-9]+"\)/g, "")
    .replace(/ \((senderName|senderAddress|replyTo)\)/g, "")
    .replace(/\ba Layout image\b/g, "an image in the email's layout")
    .replace(/\bthe Theme's /g, "the Brand's ");
}
