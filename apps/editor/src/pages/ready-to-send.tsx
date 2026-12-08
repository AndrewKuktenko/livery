import { DEFAULT_LOCALE, type PublishSelection, type VersionCheck } from "@livery/contract";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { CheckIcon, ChevronRightIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { api, call } from "../api.ts";
import { queryKeys } from "../data.ts";
import { useDeveloperDetails } from "../developer-mode.ts";
import {
  escapeRegExp,
  inItsLanguage,
  inWords,
  sentence,
  useEmailNames,
  withoutPrefix,
} from "./check-list.tsx";
import { SenderFix, useRealSender } from "./sent-from.tsx";
import type { TemplateFocus } from "./template-page.tsx";

/**
 * "Ready to send?" (spec #50, docs/adr/0058): the publish checks on the drafts, in the Publish
 * review, as one plain list in two parts. "Fix before publishing" (errors) holds the publish back;
 * "Suggestions" (the warnings people can act on: links, descriptions, the subject and preview
 * text, spam words, how inboxes show it) never do. Each item opens its email at the block or line
 * it's about. An email's review lists that email's checks alone: another email is named only
 * when its problem would refuse this publish too, with why.
 */

/** What the two parts are called, wherever checks show. */
export const FIX_FIRST = "Fix before publishing";
export const SUGGESTIONS = "Suggestions";

/** The warnings the list shows. The others (unused text, undeclared variables) are developers'. */
export const READY_WARNINGS: readonly VersionCheck["check"][] = [
  "links",
  "alt_text",
  "subject_length",
  "preview_text",
  "spam_words",
  "size",
  "html_support",
  "transparent_image",
];

/** One line of the list. */
/** Whether a check is about the email's English text (or about no language at all). */
const english = (check: VersionCheck) => !check.locale || check.locale === DEFAULT_LOCALE;

export interface ReadyItem {
  id: string;
  level: VersionCheck["level"];
  /** The email it's about; none for the Brand's own (its sender address). */
  template?: string;
  /** Where in the email: a block, the subject or the preview text. */
  focus: TemplateFocus;
  said: string;
  /** The check's message as the API wrote it: a row's tooltip, with developer details on. */
  raw: string;
  /** The language its text is in, when not English: its row opens the email in it. */
  language?: string;
  /**
   * Set on another email's problem in an email's review, which the publish would be refused
   * over: `brand` when the Brand or details going along would break it, `live` when it's live
   * with the problem already (a page one of its links goes to has gone).
   */
  other?: "brand" | "live";
}

export interface ReadyToSendState {
  checking: boolean;
  /**
   * Whether a run's result is in already, while another runs (the "Also publish" box changed what
   * goes live): the list keeps showing it, so nothing moves under the mouse. Left out: `!checking`.
   */
  checked?: boolean;
  /** Why the checks couldn't run; the review goes on without them. */
  failed?: string;
  mustFix: ReadyItem[];
  suggestions: ReadyItem[];
}

/**
 * What a publish is about, for which checks its list shows: some emails (with whether the Brand
 * or details go along), the Brand or the details alone (which reach every live email), or every
 * draft.
 */
export type ReadyScope =
  | { about: "emails"; templates: readonly string[]; shared: boolean }
  | { about: "brand" }
  | { about: "everything" };

/** The scope of a publish of `only` (null: every draft). */
export function readyScope(only: PublishSelection | null): ReadyScope {
  if (only === null) return { about: "everything" };
  if (only.templates.length === 0) return { about: "brand" };
  return {
    about: "emails",
    templates: only.templates,
    shared: only.theme || only.layout || only.details || (only.detailFields?.length ?? 0) > 0,
  };
}

/**
 * The checks for a review that's `open`, of what a publish of `only` would put live (the API
 * compiles the same thing to decide, so every error here is one it would refuse over, and no
 * other draft's problems are among them). A run starts each time the review opens or `only`
 * changes, and the review never waits for it. `only` undefined: not known yet, nothing runs.
 */
export function useReadyToSend(
  workspaceId: string,
  open: boolean,
  only: PublishSelection | undefined,
): ReadyToSendState {
  const run = useQuery({
    queryKey: [...queryKeys.checks(workspaceId), only],
    queryFn: () => call(api(workspaceId).v1.checks.$post({ json: { only } })),
    enabled: open && only !== undefined,
    refetchOnMount: "always",
    staleTime: 0,
    // What goes live changed (the "Also publish" box): the last run stays until the new one is in.
    placeholderData: (previous) => previous,
  });
  return {
    ...readyItems(run.data?.checks ?? [], only ? readyScope(only) : { about: "everything" }),
    checking: open && (only === undefined || run.isFetching),
    checked: run.data !== undefined,
    failed: run.error?.message,
  };
}

/** The warnings a Brand or details publish lists: what the Brand's look can cause in an email. */
const BRAND_WARNINGS: readonly VersionCheck["check"][] = ["transparent_image", "size"];

/**
 * The list for checks that already ran on what `scope` publishes (a check run's, a publish
 * request's, a preview's), one line per problem. Every error is listed, since any refuses the
 * publish: another email's in an email's review says why it's there (`other`). Of the warnings
 * people can act on, an email's review lists that email's alone, a Brand or details publish
 * those the Brand can cause, and a publish of everything all of them.
 */
export function readyItems(
  checks: readonly VersionCheck[],
  scope: ReadyScope,
): Pick<ReadyToSendState, "mustFix" | "suggestions"> {
  const own = (template: string | undefined) =>
    scope.about !== "emails" || (template !== undefined && scope.templates.includes(template));
  const suggested = (check: VersionCheck) =>
    READY_WARNINGS.includes(check.check) &&
    (scope.about === "everything" ||
      (scope.about === "brand" ? BRAND_WARNINGS.includes(check.check) : own(check.template)));
  const items = new Map<string, ReadyItem>();
  // English's first: a problem in a text another language only inherits is the English text's,
  // said once, not again for each language that falls back to it (docs/adr/0119).
  const ordered = [...checks.filter(english), ...checks.filter((check) => !english(check))];
  for (const check of ordered) {
    if (check.level === "warning" && !suggested(check)) continue;
    const said = plainWords(check);
    const focus = focusOf(check);
    // One line per problem, however many levels or languages share the text.
    const id = [
      check.level,
      check.template ?? "",
      focus.block ?? focus.field ?? "",
      wordsOf(check),
    ].join("\n");
    if (items.has(id)) continue;
    const language = english(check) ? undefined : check.locale;
    const other =
      scope.about === "emails" && check.template !== undefined && !own(check.template)
        ? scope.shared
          ? ("brand" as const)
          : ("live" as const)
        : undefined;
    items.set(id, {
      id,
      level: check.level,
      template: check.template,
      focus,
      said,
      raw: check.message,
      ...(other && { other }),
      ...(language && { language }),
    });
  }
  const all = [...items.values()];
  return {
    mustFix: all.filter((item) => item.level === "error"),
    suggestions: all.filter((item) => item.level === "warning"),
  };
}

/**
 * The list, at the top of the review: while it runs, a line saying so; with nothing to fix, a
 * line saying that; else what to fix before publishing, then the suggestions. `onGo` closes the
 * review as an item opens its email.
 */
export function ReadyToSend({
  workspaceId,
  ready,
  onGo,
  alone,
}: {
  workspaceId: string;
  ready: ReadyToSendState;
  onGo: () => void;
  /**
   * The one email the list is about, by name, when it isn't a Workspace's (a common email): its
   * items say that name and open nothing, the email being the page behind the review.
   */
  alone?: string;
}) {
  const names = useEmailNames(workspaceId);
  const nameOf = alone === undefined ? names : () => alone;
  // Not a check: how the Workspace sends decides it, and the Brand fixes it for every email.
  const sender = useRealSender(workspaceId);
  const repliesUnread = alone === undefined && sender?.repliesUnread === true;
  const { checking, failed, mustFix, suggestions } = ready;
  const checked = ready.checked ?? !checking;
  const nothing = !failed && checked && mustFix.length === 0 && suggestions.length === 0;
  const clear = nothing && !checking;
  return (
    <section aria-label="Ready to send?" className="mb-5 rounded-lg border">
      <div className="flex items-baseline gap-3 px-3 pt-2.5 pb-2">
        <h3 className="text-sm font-semibold">Ready to send?</h3>
        <p aria-live="polite" className="ml-auto text-xs text-muted-foreground">
          {checking
            ? "Checking links, images and wording…"
            : failed
              ? "Couldn't check the emails just now"
              : clear
                ? ""
                : summary(mustFix.length, suggestions.length)}
        </p>
      </div>
      {nothing && (
        <p className="flex items-center gap-2 px-3 pb-3 text-sm">
          <CheckIcon className="text-success" />
          Nothing to fix: the links, images, subject and preview text look right.
        </p>
      )}
      {mustFix.length > 0 && (
        <ItemList
          title={FIX_FIRST}
          tone="error"
          items={mustFix}
          workspaceId={workspaceId}
          nameOf={nameOf}
          linked={alone === undefined}
          onGo={onGo}
        />
      )}
      {suggestions.length > 0 && (
        <ItemList
          title={SUGGESTIONS}
          note="You can publish without these."
          tone="warning"
          items={suggestions}
          workspaceId={workspaceId}
          nameOf={nameOf}
          linked={alone === undefined}
          onGo={onGo}
        />
      )}
      {repliesUnread && sender && (
        <p role="note" className="border-t px-3 py-2.5 text-sm text-warning">
          <SenderFix workspaceId={workspaceId} sender={sender} />
        </p>
      )}
    </section>
  );
}

function summary(mustFix: number, suggestions: number): string {
  const parts = [
    mustFix > 0 ? `${String(mustFix)} to fix` : "",
    suggestions > 0
      ? `${String(suggestions)} ${suggestions === 1 ? "suggestion" : "suggestions"}`
      : "",
  ];
  return parts.filter(Boolean).join(", ");
}

function ItemList({
  title,
  note,
  tone,
  items,
  workspaceId,
  nameOf,
  linked,
  onGo,
}: {
  title: string;
  note?: string;
  tone: "error" | "warning";
  items: ReadyItem[];
  workspaceId: string;
  nameOf: (key: string) => string;
  linked: boolean;
  onGo: () => void;
}) {
  return (
    <div role="group" aria-label={title} className="border-t px-3 pt-2.5 pb-2">
      <h4
        className={cn(
          "text-xs font-semibold",
          tone === "error" ? "text-destructive" : "text-warning",
        )}
      >
        {title} · {items.length}
      </h4>
      {note && <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>}
      <ReadyRows
        tone={tone}
        items={items}
        workspaceId={workspaceId}
        nameOf={nameOf}
        linked={linked}
        onGo={onGo}
        className="-mx-1.5 mt-1.5 max-h-56 overflow-y-auto"
      />
    </div>
  );
}

/**
 * The lines themselves, wherever problems are listed in the Publish review's words (the review,
 * Send test, the preview): each opens its email at the block or line it's about, and shows "›"
 * only when it opens something.
 */
export function ReadyRows({
  tone,
  items,
  workspaceId,
  nameOf,
  linked = true,
  onGo,
  className,
}: {
  tone: "error" | "warning";
  items: readonly ReadyItem[];
  workspaceId: string;
  nameOf: (key: string) => string;
  /** False where the email isn't a Workspace's (a common email): nothing opens. */
  linked?: boolean;
  /** Called as an item opens its email: closes the dialog the list is in. */
  onGo?: () => void;
  className?: string;
}) {
  const { key: open } = useParams({ strict: false });
  // The message as Livery wrote it, keys and all, is for developers.
  const developer = useDeveloperDetails();
  return (
    <ul className={cn("flex flex-col", className)}>
      {items.map((item) => (
        <li key={item.id}>
          <ItemLink item={item} workspaceId={workspaceId} linked={linked} onGo={onGo}>
            <span
              aria-hidden
              className={cn(
                "mt-[0.4375rem] size-1.5 shrink-0 rounded-full",
                tone === "error" ? "bg-destructive" : "bg-warning",
              )}
            />
            <span className="min-w-0 flex-1 break-words">
              {/* The email open behind the review goes without saying; any other is named,
                    and one this publish isn't about says why it's here. */}
              {item.other !== undefined && item.template !== undefined ? (
                <span className="font-medium">
                  {item.other === "brand"
                    ? `Your Brand goes live too, and it would break ${nameOf(item.template)}: `
                    : `${nameOf(item.template)} is live with a problem, and nothing publishes until it's fixed: `}
                </span>
              ) : (
                (item.template === undefined || (linked && item.template !== open)) && (
                  <>
                    <span className="font-medium">
                      {item.template === undefined ? "Brand" : nameOf(item.template)}:
                    </span>{" "}
                  </>
                )
              )}
              <span title={developer ? item.raw : undefined}>{item.said}</span>
            </span>
            {opens(item, linked, open) && (
              <ChevronRightIcon className="mt-0.5 text-muted-foreground group-hover:text-foreground" />
            )}
          </ItemLink>
        </li>
      ))}
    </ul>
  );
}

/**
 * Whether an item opens anything: not where nothing is linked, and not one about nowhere in
 * particular in the email already open behind the list (a link to it would do nothing).
 */
function opens(item: ReadyItem, linked: boolean, open: string | undefined): boolean {
  const nowhere = item.focus.block === undefined && item.focus.field === undefined;
  return linked && !(item.template !== undefined && item.template === open && nowhere);
}

const ITEM =
  "group flex items-start gap-2.5 rounded-md px-1.5 py-1.5 text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/70";

/** The item as a link to where it is: its email's block or line, or the Brand. */
function ItemLink({
  item,
  workspaceId,
  linked,
  onGo,
  children,
}: {
  item: ReadyItem;
  workspaceId: string;
  linked: boolean;
  onGo?: () => void;
  children: ReactNode;
}) {
  const { key: open } = useParams({ strict: false });
  if (!opens(item, linked, open)) {
    return <div className={cn(ITEM, "hover:bg-transparent")}>{children}</div>;
  }
  if (item.template === undefined) {
    return (
      <Link to="/w/$workspaceId/theme" params={{ workspaceId }} onClick={onGo} className={ITEM}>
        {children}
      </Link>
    );
  }
  return (
    <Link
      to="/w/$workspaceId/templates/$key"
      params={{ workspaceId, key: item.template }}
      search={{ ...item.focus, ...(item.language && { language: item.language }) }}
      onClick={onGo}
      className={ITEM}
    >
      {children}
    </Link>
  );
}

/** Where in its email a check points: its block, else the subject or preview text it's about. */
function focusOf(check: VersionCheck): TemplateFocus {
  if (check.element !== undefined) {
    // A link's check opens that link: its address, and its words when the message names them.
    const url = check.check === "links" ? /\((https?:\/\/[^\s)]+)\)/.exec(check.message)?.[1] : "";
    const words = /the link "([^"]+)"/.exec(check.message)?.[1];
    return {
      block: check.element,
      ...(url && { link: url }),
      ...(url && words && { linkText: words }),
    };
  }
  // A block that shares its ID with another: the email's own one, to remove or keep.
  const twice = /Element ID "(el_[A-Za-z0-9]+)" is used twice/.exec(check.message)?.[1];
  if (twice !== undefined) return { block: twice };
  // About a block's text, by the name the API files it under: that block.
  const written = /Slot "(el_[A-Za-z0-9]+)\.(?:text|label|alt)"/.exec(check.message)?.[1];
  if (written !== undefined) return { block: written };
  const line = /Slot "(subject|preheader)"/.exec(check.message)?.[1];
  if (line !== undefined) return { field: line as "subject" | "preheader" };
  if (check.check === "subject_length" || check.check === "spam_words") return { field: "subject" };
  if (check.check === "slots" && MISSING_SUBJECT.test(check.message)) return { field: "subject" };
  if (check.check === "preview_text") return { field: "preheader" };
  // A new email's own starting words, still there: the line they're in.
  if (check.check === "starter_text") {
    return { field: /the preview text/.test(check.message) ? "preheader" : "subject" };
  }
  return {};
}

/**
 * A check's message as the list says it, after its email's name: without the level, email and
 * language it starts with, in the editor's words. An image Element without alt text gets the
 * designer's word for it, a description.
 */
function plainWords(check: VersionCheck): string {
  // A problem in another language's text says which, by name: "French: …" (docs/adr/0119).
  return inItsLanguage(check, wordsOf(check));
}

function wordsOf(check: VersionCheck): string {
  if (check.check === "alt_text" && check.element !== undefined) {
    return "An image has no description. Write what it shows, for people who can't see images.";
  }
  if (check.check === "slots" && MISSING_SUBJECT.test(check.message)) {
    return "It has no subject yet. Write one.";
  }
  if (check.check === "slots" && MISSING_BODY.test(check.message)) {
    return "It has nothing in it yet. Add a block.";
  }
  // What a draft that doesn't compile says, as a manager would: where, what, and what to do.
  // The engine's own words are the row's tooltip, with developer details on.
  if (check.check === "liquid") {
    if (check.message.startsWith("Layout")) {
      return "The email's layout has something Livery can't use. Ask a developer to look at it.";
    }
    const unfinished = /(?:output|tag) "(\{[{%]\s*[^\s"<}%]*)/.exec(check.message)?.[1];
    return unfinished
      ? `${whereOf(check)} has a field that wasn't finished ("${unfinished.trim()}"). ${AGAIN}`
      : `${whereOf(check)} has a field written in a way Livery can't use. ${AGAIN}`;
  }
  if (check.check === "variables" && check.level === "error") {
    const used = / uses (.+?), which /.exec(check.message)?.[1];
    return `${whereOf(check)} ${gone(used)}. ${TAKE_OUT}`;
  }
  if (check.check === "render") {
    const missing = /undefined variable: ([^,\s]+)/.exec(check.message)?.[1];
    return missing
      ? `It ${gone(missing)}, so it can't be put together. ${TAKE_OUT}`
      : "It can't be put together with its fields' examples. Check its fields and conditions.";
  }
  const key = check.template;
  let said = inWords(withoutPrefix(check));
  if (key !== undefined) {
    // "the text of a block (en-US) of booking.confirmed": the email goes without saying, and
    // one that starts with its key ("booking.confirmed uses …") says "It".
    // Whichever language it's in: that is said by name, before it (`inItsLanguage`).
    said = said.replace(new RegExp(` \\([A-Za-z0-9-]+\\) of ${escapeRegExp(key)}`), "");
    if (said.startsWith(`${key} `)) said = `It${said.slice(key.length)}`;
  }
  // Where in the compiled email: nothing a person can look up.
  return sentence(said.replace(/, line:\d+, col:\d+\.?$/, ""));
}

/** What to do about a field an email can't use, in the designer's own words. */
const AGAIN = "Delete it and insert it again from Insert a field.";

/**
 * Text that reads fields the email doesn't have: one mistyped, or one removed since (an earlier
 * Version going back may read one). Its key is all there is to name it by.
 */
function gone(keys: string | undefined): string {
  if (keys === undefined) return "uses a field this email doesn't have";
  return keys.includes(", ")
    ? `uses fields this email doesn't have, named in its text as ${keys}`
    : `uses a field this email doesn't have, named in its text as ${keys}`;
}

/** What to do about text reading a field the email doesn't have: Insert a field may not have it. */
const TAKE_OUT = "Remove it from the text.";

/** Where a check about written words is: the subject, the preview text, or a block's text. */
function whereOf(check: VersionCheck): string {
  const line = /Slot "(subject|preheader)"/.exec(check.message)?.[1];
  if (line === "subject") return "The subject";
  if (line === "preheader") return "The preview text";
  return /Slot "el_[A-Za-z0-9]+\.label"/.test(check.message) ? "A button" : "A text block";
}

/** The `slots` errors of an email nobody has written yet. */
const MISSING_SUBJECT = /has no en-US subject/;
const MISSING_BODY = /has no en-US body/;
