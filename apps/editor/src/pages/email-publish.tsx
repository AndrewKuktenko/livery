import {
  draftsDigest,
  selectedPaths,
  type Drafts,
  type PublishRequest,
  type PublishResult,
  type PublishSelection,
  type VersionCheck,
} from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { ChevronRightIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { Label, Textarea } from "@/components/ui/input";
import { Toast } from "@/components/ui/toast";
import { LoadFailed } from "@/components/load-failed";
import { cn } from "@/lib/utils";
import { api, ApiError, call } from "../api.ts";
import {
  currentMemberQuery,
  draftsQuery,
  publishRequestsQuery,
  queryKeys,
  sectionsQuery,
  templatesQuery,
  useIsManager,
  useRole,
} from "../data.ts";
import { formatAgo, formatMoment } from "../dates.ts";
import { queries } from "../queries.tsx";
import { useAllSaved, useSaving } from "../saving.tsx";
import { track } from "../telemetry.ts";
import { WORKSPACE_DETAILS } from "../workspace-details.ts";
import { ActorName } from "./actor-name.tsx";
import { CheckList } from "./check-list.tsx";
import { readyItems, readyScope, ReadyToSend, useReadyToSend } from "./ready-to-send.tsx";
import { emailName, templateTitle } from "./template-title.ts";
import {
  alongOf,
  alongWords,
  detailsPart,
  emailPart,
  goesWith,
  OPEN_PUBLISH,
  openPagePublish,
  partChanges,
  publishChanges,
  sectionPart,
  themePart,
  type Along,
  type PublishPart,
} from "./publish-part.ts";
import { changedPaths, changeSummary, countChanges, DiffView } from "./version-diff.tsx";

export {
  alongOf,
  detailsPart,
  emailPart,
  openPagePublish,
  partChanges,
  publishChanges,
  sectionPart,
  themePart,
  type PublishPart,
};

/** The emails that are live (a publish took them), or undefined while that isn't known. */
function useLiveEmails(workspaceId: string) {
  const drafts = useQuery(draftsQuery(workspaceId));
  const templates = useQuery(templatesQuery(workspaceId));
  if (!drafts.data || !templates.data) return undefined;
  const { values, changes } = drafts.data;
  return templates.data.templates.filter(
    ({ key }) =>
      Object.hasOwn(values, `templates/${key}`) && !changes.added.includes(`templates/${key}`),
  );
}

/**
 * What a publish does, wherever a review says it: it changes what's sent from then on, and sends
 * nothing itself (Send does that).
 */
export const PUBLISH_MEANS =
  "From now on, this version is what's sent. Publishing doesn't send it to anyone.";

/**
 * What a Brand or details publish says it changes: every email that's live, by name, since every
 * email reads them.
 */
export function LiveEmails({
  workspaceId,
  what = "it",
}: {
  workspaceId: string;
  /** What publishes, as the line with no live email calls it: "your Brand". */
  what?: string;
}) {
  const live = useLiveEmails(workspaceId);
  if (!live) return null;
  return (
    <section aria-label="Emails this changes" className="mb-4 rounded-md bg-muted/60 px-3 py-2">
      {live.length === 0 ? (
        <p className="text-sm">
          No email is live yet. Your emails use {what} once you publish one.
        </p>
      ) : (
        <>
          <p className="text-sm font-medium">
            {live.length === 1
              ? "This email changes"
              : `These ${String(live.length)} emails change`}
          </p>
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {live.map((template) => (
              <li
                key={template.key}
                className="rounded-sm border bg-background px-2 py-0.5 text-xs font-medium"
              >
                {emailName(template)}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/**
 * What a synced section's publish says (docs/adr/0066): the emails that go live with it, by
 * name, each with its other changes.
 */
export function LiveEmailsOf({ names, what }: { names: readonly string[]; what: string }) {
  return (
    <section aria-label="Emails this publishes" className="mb-4 rounded-md bg-muted/60 px-3 py-2">
      {names.length === 0 ? (
        <p className="text-sm">
          No email uses {what} yet: it goes live with the first one that does.
        </p>
      ) : (
        <>
          <p className="text-sm font-medium">
            {names.length === 1
              ? "This email goes live with it"
              : `These ${String(names.length)} emails go live with it`}
          </p>
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {names.map((name) => (
              <li
                key={name}
                className="rounded-sm border bg-background px-2 py-0.5 text-xs font-medium"
              >
                {name}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs text-muted-foreground">
            Anything else changed in {names.length === 1 ? "it" : "them"} goes live too.
          </p>
        </>
      )}
    </section>
  );
}

/**
 * Publish on the Brand page or on Settings › Details, with the emails it changes, and the requests
 * waiting for it: everything those pages need to publish on their own.
 */
export function SharedPartPublish({
  workspaceId,
  kind,
  children,
}: {
  workspaceId: string;
  kind: "theme" | "details";
  /** Where the requests go: under the page's title. */
  children: (requests: ReactNode, button: ReactNode) => ReactNode;
}) {
  const drafts = useQuery(draftsQuery(workspaceId));
  const part = kind === "theme" ? themePart(drafts.data) : detailsPart();
  return children(
    <PartRequests workspaceId={workspaceId} part={part} />,
    <PublishPartButton
      workspaceId={workspaceId}
      part={part}
      state
      details={
        <LiveEmails workspaceId={workspaceId} what={kind === "theme" ? "your Brand" : "them"} />
      }
    />,
  );
}

/** Everything a publish changes refreshes: the Versions, the drafts, the requests. */
async function refreshPublishing(workspaceId: string): Promise<void> {
  await Promise.all(
    [
      queryKeys.versions(workspaceId),
      queryKeys.draftStatus(workspaceId),
      queryKeys.drafts(workspaceId),
      queryKeys.publishRequests(workspaceId),
    ].map((queryKey) => queries.invalidateQueries({ queryKey })),
  );
}

/** `partChanges` for the Workspace's drafts (0 while loading). */
export function usePartChanges(workspaceId: string, part: PublishPart): number {
  const drafts = useQuery(draftsQuery(workspaceId));
  return drafts.data ? partChanges(drafts.data, part) : 0;
}

/** The pending requests for `part`, newest first. */
export function usePartRequests(workspaceId: string, part: PublishPart): PublishRequest[] {
  const requests = useQuery(publishRequestsQuery(workspaceId));
  return (requests.data?.requests ?? []).filter(
    (request) => request.status === "pending" && part.asks(request.only),
  );
}

/** A Member's requests for `part`, newest first, whatever became of them. */
function requestsFor(requests: readonly PublishRequest[], part: PublishPart): PublishRequest[] {
  return requests.filter((request) => part.asks(request.only));
}

/**
 * The newest request for `part`, when a Manager declined it and the part is still as it was
 * declined (docs/adr/0083): changing it or asking again ends it.
 */
export function usePartDeclined(
  workspaceId: string,
  part: PublishPart,
): PublishRequest | undefined {
  const requests = useQuery(publishRequestsQuery(workspaceId));
  const [latest] = requestsFor(requests.data?.requests ?? [], part);
  return latest?.status === "rejected" && latest.editedSince.length === 0 ? latest : undefined;
}

/**
 * What each email's newest request says, for the list of emails: "waiting" while a Manager hasn't
 * decided it, "declined" while it's as it was declined. Nothing once it changed or went live.
 */
export function useEmailRequestStates(
  workspaceId: string,
): (
  key: string,
  name: string,
) => { state: "waiting" | "declined"; request: PublishRequest } | undefined {
  const requests = useQuery(publishRequestsQuery(workspaceId));
  return (key, name) => {
    const [latest] = requestsFor(requests.data?.requests ?? [], emailPart(key, name));
    if (!latest || latest.editedSince.length > 0) return undefined;
    if (latest.status === "pending") return { state: "waiting", request: latest };
    return latest.status === "rejected" ? { state: "declined", request: latest } : undefined;
  };
}

/** "Declined by Mona: “Keep the old subject”", in one line, for the list of emails. */
export function DeclinedLine({
  workspaceId,
  request,
}: {
  workspaceId: string;
  request: PublishRequest;
}) {
  return (
    <span className="truncate text-xs text-muted-foreground">
      Declined by{" "}
      <ActorName workspaceId={workspaceId} memberId={request.decidedBy?.memberId ?? null} />
      {request.reason ? <>: “{request.reason}”</> : null}
    </span>
  );
}

/**
 * Why the button is greyed, in a line under it and out of the row. It ends at the button's right
 * edge; where that would run it off the window's left (a phone, the button at the left), it
 * starts at the button's left edge instead.
 */
function Reason({ children }: { children: ReactNode }) {
  const line = useRef<HTMLSpanElement>(null);
  const [fromLeft, setFromLeft] = useState(false);
  useLayoutEffect(() => {
    const place = () => {
      const parent = line.current?.parentElement;
      if (!line.current || !parent) return;
      // The button's right edge on the page, summed up through what it's laid out in.
      let right = parent.offsetWidth;
      for (let box: Element | null = parent; box instanceof HTMLElement; box = box.offsetParent) {
        right += box.offsetLeft;
      }
      setFromLeft(right - line.current.offsetWidth < 0);
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [children]);
  return (
    <span
      ref={line}
      className={cn(
        "pointer-events-none absolute top-full mt-0.5 text-xs whitespace-nowrap text-muted-foreground",
        fromLeft ? "left-0" : "right-0",
      )}
    >
      {children}
    </span>
  );
}

/**
 * The part's one action: Publish for a Manager, "Ask a Manager to publish" for an Editor, nothing
 * for a Viewer. Off while nothing in it waits, or while an edit is still saving. `changes` lists
 * what else the dialog says, such as the emails a Brand change reaches.
 */
export function PublishPartButton({
  workspaceId,
  part,
  details,
  state = false,
}: {
  workspaceId: string;
  part: PublishPart;
  details?: ReactNode;
  /** Says "Not live yet ·" before it while changes wait (Brand, Settings › Details). */
  state?: boolean;
}) {
  const isManager = useIsManager(workspaceId);
  const role = useRole(workspaceId);
  const drafts = useQuery(draftsQuery(workspaceId));
  const changes = usePartChanges(workspaceId, part);
  const allSaved = useAllSaved();
  const saving = useSaving();
  const mine = usePartRequests(workspaceId, part);
  const [open, setOpen] = useState(false);
  const [published, setPublished] = useState<PublishResult>();
  const [asked, setAsked] = useState(false);
  // An Editor's request waits while the drafts are as they asked.
  const waiting = !isManager && mine.some((request) => request.editedSince.length === 0);
  const reviewable = isManager && mine.some((request) => request.editedSince.length === 0);
  const allowed = isManager || role === "editor";
  const why = !allowed
    ? "Viewers can't publish"
    : drafts.error
      ? `Couldn't read the changes: ${drafts.error.message}. Reload the page to try again`
      : !drafts.data
        ? "Reading the changes…"
        : changes === 0
          ? `Nothing to publish: ${part.name} is what recipients get`
          : !allSaved
            ? "Waits until every edit is saved"
            : waiting
              ? "Waiting for a Manager to publish your changes"
              : undefined;
  // The header's change count opens this, when it can open.
  useEffect(() => {
    if (why !== undefined) return undefined;
    const openIt = () => setOpen(true);
    window.addEventListener(OPEN_PUBLISH, openIt);
    return () => window.removeEventListener(OPEN_PUBLISH, openIt);
  }, [why]);
  if (!allowed) return null;
  // `why` in a word or two, beside the greyed button: it's never greyed without saying so.
  const reason =
    why === undefined || !drafts.data
      ? undefined
      : changes === 0
        ? "Nothing to publish"
        : !allSaved
          ? // What the header says: one status at a time, never "Not saved" beside "Saving…".
            saving.error
            ? "Not saved"
            : saving.asking
              ? "Waiting for your answer"
              : "Saving…"
          : waiting
            ? "Waiting for a Manager"
            : undefined;
  const button = (
    <Button
      size="sm"
      // While an Editor's request waits, its "Review and publish" is the one primary action.
      variant={changes > 0 && !waiting && !reviewable ? "default" : "outline"}
      disabled={why !== undefined}
      title={why}
      onClick={() => setOpen(true)}
    >
      {isManager ? "Publish" : waiting ? "Asked a Manager" : "Ask a Manager to publish"}
    </Button>
  );
  return (
    <>
      {state && changes > 0 ? (
        <span className="inline-flex items-center gap-2 text-sm whitespace-nowrap text-muted-foreground">
          <span>
            Not live yet <span aria-hidden>·</span>
          </span>
          {button}
        </span>
      ) : (
        // Why it's greyed, under the button and out of the row: "Saving…" comes and goes with
        // every edit, and the header's buttons stay where they are.
        <span className="relative inline-flex">
          {button}
          {reason && <Reason>{reason}</Reason>}
        </span>
      )}
      {isManager ? (
        <PublishPartDialog
          workspaceId={workspaceId}
          part={part}
          open={open}
          details={details}
          onClose={() => setOpen(false)}
          onPublished={(result) => {
            setOpen(false);
            setPublished(result);
          }}
        />
      ) : (
        <AskPartDialog
          workspaceId={workspaceId}
          part={part}
          open={open}
          onClose={() => setOpen(false)}
          onSent={() => {
            setOpen(false);
            setAsked(true);
          }}
        />
      )}
      {published && (
        <PublishOutcome
          result={published}
          error={null}
          title={`${part.name} is live`}
          onDismiss={() => setPublished(undefined)}
        />
      )}
      {asked && (
        <Toast
          tone="success"
          role="status"
          title="Sent to your Managers"
          onDismiss={() => setAsked(false)}
        >
          <p className="mt-1 text-sm text-muted-foreground">
            They see it under Waiting for you, and {part.name} goes live once one of them approves
            it. If you change it before then, ask again.
          </p>
        </Toast>
      )}
    </>
  );
}

/** "your logo, your colours and your phone". */
function listedWords(words: readonly string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)!}`;
}

/** `part.selection`, with what goes along: the first Brand always, the rest when `take`. */
function alongSelection(
  part: PublishPart,
  along: Along | undefined,
  take: boolean,
): PublishSelection {
  if (!along) return part.selection;
  const paths = [...along.first.paths, ...(take ? along.optional.paths : [])];
  const fields = paths
    .filter((path) => path.startsWith("details/"))
    .map((path) => path.slice("details/".length));
  return {
    ...part.selection,
    theme: part.selection.theme || paths.some((path) => path.startsWith("theme/")),
    layout: part.selection.layout || paths.some((path) => path.startsWith("layout")),
    ...(fields.length > 0 && { detailFields: fields }),
  };
}

/** The one email `part` publishes, by key; none for the Brand, the details or a section. */
function emailOf(part: PublishPart): string | undefined {
  const { templates, sections } = part.selection;
  return templates.length === 1 && (sections?.length ?? 0) === 0 ? templates[0] : undefined;
}

/** "your logo and your colours" → "logo, colours": the Brand's parts, in brackets after it. */
function bare(words: readonly string[]): string {
  return words.map((word) => word.replace(/^your /, "")).join(", ");
}

/**
 * A review's changes in one line ("Subject changed · 2 blocks changed"), with the full before and
 * after (`children`) behind "See what changed".
 */
function SeeWhatChanged({
  summary,
  expanded,
  onExpanded,
  children,
}: {
  summary: string;
  expanded: boolean;
  onExpanded: (expanded: boolean) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div>
      <p className="font-medium text-pretty">{summary || "Nothing waiting to publish."}</p>
      {summary && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={`${id}-changes`}
          onClick={() => onExpanded(!expanded)}
          className="mt-1 -ml-1 inline-flex items-center gap-1 rounded-sm px-1 py-0.5 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/70"
        >
          <ChevronRightIcon aria-hidden className={cn("size-3.5", expanded && "rotate-90")} />
          See what changed
        </button>
      )}
      {expanded && (
        <div id={`${id}-changes`} className="mt-3 border-l-2 pl-3">
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * What a review of the Brand, the details or a section says goes live, as an email's does
 * (`GoesLive`): the first time the Brand publishes, that it goes live, with no list (nothing of
 * it was live to compare with); after that its changes in one line, the before and after behind
 * "See what changed".
 */
function PartGoesLive({
  part,
  shown,
  goes,
  expanded,
  onExpanded,
}: {
  part: PublishPart;
  shown: Drafts;
  goes: (path: string) => boolean;
  expanded: boolean;
  onExpanded: (expanded: boolean) => void;
}) {
  const firstBrand = part.selection.theme && !shown.themePublished;
  const paths = changedPaths(shown.changes).filter(goes);
  const summary = changeSummary(shown.changes, paths);
  return (
    <section aria-label="What goes live" className="mb-5 text-sm">
      {firstBrand && summary ? (
        <p>
          <span className="font-medium">Your Brand</span> ({bare(alongWords(paths))}) goes live for
          the first time.
        </p>
      ) : (
        <SeeWhatChanged summary={summary} expanded={expanded} onExpanded={onExpanded}>
          <DiffView diff={shown.changes} writers={shown.writers} only={goes} />
        </SeeWhatChanged>
      )}
    </section>
  );
}

/**
 * What an email's review says goes live, in place of a list of changes. The first time, that the
 * email goes live (and the Brand with it): nothing of it was live to compare with. After that,
 * its changes in one line ("Subject changed · 2 blocks changed"), with the full before and after
 * behind "See what changed". The Brand and details changes that go along are named once, in the
 * box that takes them, ticked by default; the first Brand goes whatever a box says.
 */
function GoesLive({
  part,
  email,
  shown,
  along,
  take,
  onTake,
  expanded,
  onExpanded,
}: {
  part: PublishPart;
  email: string;
  shown: Drafts;
  along: Along | undefined;
  take: boolean;
  onTake: (take: boolean) => void;
  expanded: boolean;
  onExpanded: (expanded: boolean) => void;
}) {
  const id = useId();
  const firstTime = shown.changes.added.includes(`templates/${email}`);
  const firstBrand = along?.first ?? { paths: [], words: [] };
  const optional = along?.optional ?? { paths: [], words: [] };
  // The list behind the summary: the email's changes, and the first Brand's, which has no box.
  const listed = (path: string) => part.owns(path) || firstBrand.paths.includes(path);
  const summary = changeSummary(shown.changes, changedPaths(shown.changes).filter(listed));
  return (
    <section aria-label="What goes live" className="mb-5 flex flex-col gap-2.5 text-sm">
      {firstTime ? (
        <div>
          <p>
            <span className="font-medium">{part.name}</span> goes live for the first time.
          </p>
          {firstBrand.words.length > 0 && (
            <p className="mt-0.5 text-muted-foreground">
              Your Brand ({bare(firstBrand.words)}) goes live with it.
            </p>
          )}
        </div>
      ) : (
        <SeeWhatChanged summary={summary} expanded={expanded} onExpanded={onExpanded}>
          <DiffView diff={shown.changes} writers={shown.writers} only={listed} />
        </SeeWhatChanged>
      )}
      {optional.words.length > 0 && (
        <div className="flex items-start gap-2">
          <input
            id={id}
            type="checkbox"
            checked={take}
            onChange={(event) => onTake(event.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-primary"
          />
          <span>
            <label htmlFor={id} className="cursor-pointer">
              Also publish {listedWords(optional.words)}
            </label>{" "}
            <InfoTip about="what else goes live">
              Every live email that uses them shows the change. If you untick them, this email goes
              live without them, and they wait until you publish them.
            </InfoTip>
          </span>
        </div>
      )}
    </section>
  );
}

/**
 * What a publish takes, in a line beside its button: "Publishes Welcome only.", and when the
 * Brand or details go along, that every live email uses them.
 */
function publishes(part: PublishPart, selection: PublishSelection): string {
  const shared = [
    selection.theme || selection.layout ? "Brand" : "",
    selection.details || (selection.detailFields?.length ?? 0) > 0 ? "workspace's fields" : "",
  ].filter(Boolean);
  const everyEmail = `your ${shared.join(" and ")}, which every live email uses`;
  if ((selection.sections?.length ?? 0) > 0) {
    return `Publishes ${part.name} in every email that uses it.`;
  }
  if (selection.templates.length === 0) return `Publishes ${everyEmail}.`;
  return shared.length > 0
    ? `Publishes ${part.name} and ${everyEmail}.`
    : `Publishes ${part.name} only.`;
}

/** Whether "Ready to send?" has anything to say: something to fix, a suggestion or a failure. */
function hasItems(ready: { failed?: string; mustFix: unknown[]; suggestions: unknown[] }): boolean {
  return ready.mustFix.length + ready.suggestions.length > 0;
}

/** Why a review's main button can't be pressed, said beside it; none when it can. */
function whyNot(
  loaded: boolean,
  changes: number,
  problems: number,
  to: "publish" | "ask",
): string | undefined {
  if (!loaded) return "Reading the changes…";
  if (changes === 0) return "Nothing to publish";
  if (problems > 0) {
    return `Fix ${String(problems)} ${problems === 1 ? "problem" : "problems"} to ${to}`;
  }
  return undefined;
}

/**
 * The drafts a review shows: the first read since it opened (the cached ones until then), kept
 * while it's open, so what it shows can't change under the reader. `renew` takes the newest
 * after a refusal.
 */
function useReviewed(workspaceId: string, open: boolean) {
  const drafts = useQuery({ ...draftsQuery(workspaceId), enabled: open, refetchOnMount: "always" });
  const [reviewed, setReviewed] = useState<Drafts>();
  // When it opened: the first drafts read since then are what it reviews.
  const [openedAt, setOpenedAt] = useState(0);
  useEffect(() => {
    setReviewed(undefined);
    setOpenedAt(open ? Date.now() : 0);
  }, [open]);
  const fresh = open && openedAt > 0 && drafts.data && drafts.dataUpdatedAt >= openedAt;
  useEffect(() => {
    if (fresh && reviewed === undefined) setReviewed(drafts.data);
  }, [fresh, reviewed]);
  return {
    // The cached drafts until the fresh read: a publish of them is refused if they were stale.
    shown: open ? (reviewed ?? drafts.data) : undefined,
    error: drafts.error,
    retry: () => void drafts.refetch(),
    renew: async () =>
      setReviewed(await queries.fetchQuery({ ...draftsQuery(workspaceId), staleTime: 0 })),
  };
}

/** "Publish Welcome?": the part's changes, and Publish. The confirm button has focus. */
function PublishPartDialog({
  workspaceId,
  part,
  open,
  details,
  onClose,
  onPublished,
}: {
  workspaceId: string;
  part: PublishPart;
  open: boolean;
  details?: ReactNode;
  onClose: () => void;
  onPublished: (result: PublishResult) => void;
}) {
  // A publish takes the drafts as they are on the server, so it goes only if the ones it chose
  // are still what the review shows (`expected`): a change saved meanwhile (another tab, a
  // colleague) is shown first, and the next Publish takes it (docs/adr/0074).
  const review = useReviewed(workspaceId, open);
  const shown = review.shown;
  const [changedMeanwhile, setChangedMeanwhile] = useState(false);
  const [take, setTake] = useState(true);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    setChangedMeanwhile(false);
    setTake(true);
    setExpanded(false);
  }, [open]);
  const email = emailOf(part);
  const live = useLiveEmails(workspaceId);
  const along = shown ? alongOf(shown, part) : undefined;
  const selection = alongSelection(part, along, take);
  const goes = goesWith(part, along, take);
  const publish = useMutation({
    mutationFn: async () => {
      if (!shown) throw new Error("The changes haven't loaded yet");
      const expected = await draftsDigest(selectedPaths(shown.values, selection));
      return call(api(workspaceId).v1.publish.$post({ json: { only: selection, expected } }));
    },
    onSuccess: async (result) => {
      track("email published", { changes: count });
      await refreshPublishing(workspaceId);
      onPublished(result);
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.code === "drafts_changed") {
        // The review now shows the newer changes, unfolded: look, then publish.
        await review.renew();
        publish.reset();
        setChangedMeanwhile(true);
        setExpanded(true);
      }
    },
  });
  const count = shown ? countChanges(shown.changes, changedPaths(shown.changes).filter(goes)) : 0;
  const checks = publish.error instanceof ApiError ? publish.error.checks : [];
  // "Ready to send?": the checks of what this publish would put live, once it's known.
  const toSend = useReadyToSend(workspaceId, open, shown ? selection : undefined);
  const why = review.error
    ? undefined
    : whyNot(shown !== undefined, count, toSend.mustFix.length, "publish");
  return (
    <Dialog
      open={open}
      onClose={() => {
        publish.reset();
        onClose();
      }}
      title={`Publish ${part.name}?`}
      description={
        email !== undefined
          ? PUBLISH_MEANS
          : // Nothing is sent with it until an email is live: the box below says so instead.
            live !== undefined && live.length > 0
            ? "From now on, your live emails are sent with it. Publishing doesn't send anything to anyone."
            : undefined
      }
    >
      <DialogBody>
        {details}
        {changedMeanwhile && (
          <p role="alert" className="mb-4 rounded-md bg-warning/10 px-3 py-2 text-sm">
            {part.name} changed while this was open, so it wasn't published. Look at what changed,
            then publish.
          </p>
        )}
        {shown && email !== undefined && (
          <GoesLive
            part={part}
            email={email}
            shown={shown}
            along={along}
            take={take}
            onTake={setTake}
            expanded={expanded}
            onExpanded={setExpanded}
          />
        )}
        {shown && email === undefined && (
          <PartGoesLive
            part={part}
            shown={shown}
            goes={goes}
            expanded={expanded}
            onExpanded={setExpanded}
          />
        )}
        {/* The Brand's or details' own review lists checks only when one applies. */}
        {(email !== undefined || hasItems(toSend)) && (
          <ReadyToSend workspaceId={workspaceId} ready={toSend} onGo={onClose} />
        )}
        {!shown &&
          (review.error ? (
            <LoadFailed what="the changes" error={review.error} onRetry={review.retry} />
          ) : (
            <p className="text-sm text-muted-foreground">Reading the changes…</p>
          ))}
        {publish.error && (
          <div role="alert" className="mt-4 text-sm text-destructive">
            <p>
              Not published:{" "}
              {checks.some((check) => check.level === "error")
                ? "fix these first."
                : publish.error.message}
            </p>
            {checks.length > 0 && <CheckList checks={checks} className="mt-2" />}
          </div>
        )}
      </DialogBody>
      <DialogFooter note={shown && publishes(part, selection)} why={why}>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          data-autofocus
          disabled={!shown || publish.isPending || why !== undefined}
          onClick={() => {
            setChangedMeanwhile(false);
            publish.mutate();
          }}
        >
          {publish.isPending ? "Publishing…" : `Publish ${part.name}`}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** For an Editor: the part's changes, a note, and "Send request" to the Managers. */
function AskPartDialog({
  workspaceId,
  part,
  open,
  onClose,
  onSent,
}: {
  workspaceId: string;
  part: PublishPart;
  open: boolean;
  onClose: () => void;
  onSent: () => void;
}) {
  const id = useId();
  const [note, setNote] = useState("");
  const review = useReviewed(workspaceId, open);
  const shown = review.shown;
  const [take, setTake] = useState(true);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    setTake(true);
    setExpanded(false);
  }, [open]);
  const email = emailOf(part);
  const along = shown ? alongOf(shown, part) : undefined;
  const selection = alongSelection(part, along, take);
  const goes = goesWith(part, along, take);
  const toSend = useReadyToSend(workspaceId, open, shown ? selection : undefined);
  const count = shown ? countChanges(shown.changes, changedPaths(shown.changes).filter(goes)) : 0;
  const why = review.error
    ? undefined
    : whyNot(shown !== undefined, count, toSend.mustFix.length, "ask");
  const send = useMutation({
    mutationFn: () =>
      call(
        api(workspaceId).v1["publish-requests"].$post({
          json: { only: selection, ...(note.trim() ? { note: note.trim() } : {}) },
        }),
      ),
    onSuccess: async () => {
      track("publish requested");
      setNote("");
      await queries.invalidateQueries({ queryKey: queryKeys.publishRequests(workspaceId) });
      onSent();
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    send.mutate();
  }

  return (
    <Dialog
      open={open}
      onClose={() => {
        send.reset();
        onClose();
      }}
      title={`Ask a Manager to publish ${part.name}?`}
      description="A Manager looks at your changes and publishes them. If you change it again before then, ask again."
    >
      <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
        <DialogBody>
          {shown && email !== undefined && (
            <GoesLive
              part={part}
              email={email}
              shown={shown}
              along={along}
              take={take}
              onTake={setTake}
              expanded={expanded}
              onExpanded={setExpanded}
            />
          )}
          {shown && email === undefined && (
            <PartGoesLive
              part={part}
              shown={shown}
              goes={goes}
              expanded={expanded}
              onExpanded={setExpanded}
            />
          )}
          {(email !== undefined || hasItems(toSend)) && (
            <ReadyToSend workspaceId={workspaceId} ready={toSend} onGo={onClose} />
          )}
          <div className="mb-4 flex flex-col gap-1.5">
            <Label htmlFor={id}>Note for the Manager (optional)</Label>
            <Textarea
              id={id}
              data-autofocus
              className="min-h-16 font-sans"
              maxLength={2000}
              placeholder="What changed, and why"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          {send.error && (
            <div role="alert" className="mb-4 text-sm text-destructive">
              <p>{send.error.message}</p>
              {send.error instanceof ApiError && send.error.checks.length > 0 && (
                <CheckList checks={send.error.checks} className="mt-2" />
              )}
            </div>
          )}
          {!shown &&
            (review.error ? (
              <LoadFailed what="the changes" error={review.error} onRetry={review.retry} />
            ) : (
              <p className="text-sm text-muted-foreground">Reading the changes…</p>
            ))}
        </DialogBody>
        <DialogFooter
          note={shown && publishes(part, selection).replace(/^Publishes/, "Asks for")}
          why={why}
        >
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!shown || send.isPending || why !== undefined}>
            {send.isPending ? "Sending…" : "Send request"}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/** Who asked, by name. */
function Asker({ workspaceId, request }: { workspaceId: string; request: PublishRequest }) {
  const { requestedBy } = request;
  return (
    <ActorName
      workspaceId={workspaceId}
      memberId={requestedBy.memberId}
      keyId={requestedBy.keyId}
      assistantName={requestedBy.assistantName}
    />
  );
}

/**
 * The requests waiting for `part`, above its page: who asked, when and why, with Approve and
 * Decline for a Manager. Nothing while none wait.
 */
export function PartRequests({ workspaceId, part }: { workspaceId: string; part: PublishPart }) {
  const waiting = usePartRequests(workspaceId, part);
  const declined = usePartDeclined(workspaceId, part);
  // Kept here: the approved request leaves the list, and its toast mustn't go with it.
  const [approved, setApproved] = useState<PublishResult>();
  // A request is about the part as it was: once a save changes it, the requests are read again,
  // so "Declined" and "Asked a Manager" go as soon as they no longer hold.
  const drafts = useQuery(draftsQuery(workspaceId));
  const tracked = waiting.length > 0 || declined !== undefined;
  const savedAt = drafts.dataUpdatedAt;
  const seen = useRef(savedAt);
  useEffect(() => {
    if (seen.current === savedAt) return;
    seen.current = savedAt;
    if (tracked) {
      void queries.invalidateQueries({ queryKey: queryKeys.publishRequests(workspaceId) });
    }
  }, [savedAt, tracked, workspaceId]);
  return (
    <>
      {declined && waiting.length === 0 && (
        <DeclinedNotice workspaceId={workspaceId} request={declined} />
      )}
      {waiting.length > 0 && (
        <div className="mb-5 flex flex-col gap-2">
          {waiting.map((request) => (
            <PartRequest
              key={request.requestId}
              workspaceId={workspaceId}
              part={part}
              request={request}
              onApproved={setApproved}
            />
          ))}
        </div>
      )}
      {approved && (
        <PublishOutcome
          result={approved}
          error={null}
          title={`${part.name} is live`}
          onDismiss={() => setApproved(undefined)}
        />
      )}
    </>
  );
}

function PartRequest({
  workspaceId,
  part,
  request,
  onApproved,
}: {
  workspaceId: string;
  part: PublishPart;
  request: PublishRequest;
  onApproved: (result: PublishResult) => void;
}) {
  const isManager = useIsManager(workspaceId);
  const param = { requestId: request.requestId };
  const [reviewing, setReviewing] = useState(false);
  const approve = useMutation({
    mutationFn: () =>
      call(api(workspaceId).v1["publish-requests"][":requestId"].approve.$post({ param })),
    onSuccess: async (approved) => {
      setReviewing(false);
      onApproved({ version: approved.version ?? 0, checks: approved.checks });
      await refreshPublishing(workspaceId);
    },
  });
  const [declining, setDeclining] = useState(false);
  const decline = useMutation({
    mutationFn: (note: string) =>
      call(
        api(workspaceId).v1["publish-requests"][":requestId"].reject.$post({
          param,
          json: note ? { reason: note } : {},
        }),
      ),
    onSuccess: async () => {
      setDeclining(false);
      await refreshPublishing(workspaceId);
    },
  });
  const changed = request.editedSince.length > 0;
  const error = approve.error;
  return (
    <section
      aria-label={`Request to publish ${part.name}`}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-warning/40 bg-warning/[0.06] px-4 py-3"
    >
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-warning" />
      {/* Wide enough to read as a line: on a phone the buttons go under it. */}
      <div className="min-w-0 flex-1 basis-64 text-sm break-words">
        <p>
          <span className="font-medium">
            <Asker workspaceId={workspaceId} request={request} />
          </span>{" "}
          asked to publish {part.name}{" "}
          <time
            dateTime={request.createdAt}
            title={formatMoment(request.createdAt)}
            className="text-muted-foreground"
          >
            {formatAgo(request.createdAt)}
          </time>
          .
        </p>
        {request.note && <p className="mt-0.5 text-muted-foreground">“{request.note}”</p>}
        {changed && (
          <p className="mt-0.5 text-xs text-muted-foreground">
            It changed after they asked, so it can't be approved as it is.{" "}
            {isManager ? "Publish it yourself, or decline it so they know to ask again." : ""}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-1 text-xs text-destructive">
            {error.message}
          </p>
        )}
      </div>
      {isManager && (
        <div className="flex shrink-0 gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={decline.isPending || approve.isPending}
            onClick={() => setDeclining(true)}
          >
            Decline
          </Button>
          <Button
            size="sm"
            disabled={changed || approve.isPending || decline.isPending}
            onClick={() => setReviewing(true)}
          >
            Review and publish
          </Button>
        </div>
      )}
      {isManager && (
        <DeclineDialog
          workspaceId={workspaceId}
          part={part}
          request={request}
          open={declining}
          declining={decline.isPending}
          error={decline.error}
          onDecline={(note) => decline.mutate(note)}
          onClose={() => {
            decline.reset();
            setDeclining(false);
          }}
        />
      )}
      {isManager && (
        <ApproveDialog
          workspaceId={workspaceId}
          part={part}
          request={request}
          open={reviewing}
          approving={approve.isPending}
          error={approve.error}
          onApprove={() => approve.mutate()}
          onClose={() => {
            approve.reset();
            setReviewing(false);
          }}
        />
      )}
    </section>
  );
}

/**
 * "Decline this request?": a note for whoever asked, if the Manager has one. Nothing is published
 * and their changes stay; they're emailed, and their page says who declined and why
 * (docs/adr/0083).
 */
function DeclineDialog({
  workspaceId,
  part,
  request,
  open,
  declining,
  error,
  onDecline,
  onClose,
}: {
  workspaceId: string;
  part: PublishPart;
  request: PublishRequest;
  open: boolean;
  declining: boolean;
  error: Error | null;
  onDecline: (note: string) => void;
  onClose: () => void;
}) {
  const id = useId();
  const [note, setNote] = useState("");
  useEffect(() => setNote(""), [open]);
  function submit(event: FormEvent) {
    event.preventDefault();
    onDecline(note.trim());
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Decline this request?"
      description={
        <>
          <Asker workspaceId={workspaceId} request={request} /> asked to publish {part.name}.
          Nothing goes live, and their changes stay as they left them.
        </>
      }
      className="w-[min(30rem,calc(100vw-2rem))]"
    >
      <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
        <DialogBody>
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center gap-1.5">
              <Label htmlFor={id}>Note for them (optional)</Label>
              <InfoTip about="the note">
                They get an email saying you declined, with this note, and see it on the page until
                they change it or ask again.
              </InfoTip>
            </span>
            <Textarea
              id={id}
              data-autofocus
              className="min-h-20 font-sans"
              maxLength={2000}
              placeholder="What to change before asking again"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              Not declined: {error.message}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={declining}>
            {declining ? "Declining…" : "Decline request"}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/**
 * Above a part's page while its newest request stands declined: who declined it, their note, and
 * what to do next. For whoever asked it reads "Your request was declined".
 */
function DeclinedNotice({
  workspaceId,
  request,
}: {
  workspaceId: string;
  request: PublishRequest;
}) {
  const me = useQuery(currentMemberQuery(workspaceId));
  const mine =
    request.requestedBy.type === "member" && request.requestedBy.memberId === me.data?.memberId;
  return (
    <section
      aria-label={mine ? "Your request was declined" : "Request declined"}
      className="mb-5 flex items-start gap-3 rounded-lg border bg-muted/50 px-4 py-3 text-sm"
    >
      <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-muted-foreground/60" />
      <div className="min-w-0 flex-1 break-words">
        <p>
          <span className="font-medium">
            Declined by{" "}
            <ActorName workspaceId={workspaceId} memberId={request.decidedBy?.memberId ?? null} />
          </span>
          {request.reason ? <>: “{request.reason}”</> : "."}{" "}
          {request.decidedAt && (
            <time
              dateTime={request.decidedAt}
              title={formatMoment(request.decidedAt)}
              className="text-muted-foreground"
            >
              {formatAgo(request.decidedAt)}
            </time>
          )}
        </p>
        <p className="mt-0.5 text-muted-foreground">
          {mine
            ? "Nothing went live. Change it, then ask again."
            : "Nothing went live. The changes are still here."}
        </p>
      </div>
    </section>
  );
}

/**
 * "Approve and publish": what the Editor changed, before and after, as they asked for it, with
 * the checks their request ran, before it goes live.
 */
function ApproveDialog({
  workspaceId,
  part,
  request,
  open,
  approving,
  error,
  onApprove,
  onClose,
}: {
  workspaceId: string;
  part: PublishPart;
  request: PublishRequest;
  open: boolean;
  approving: boolean;
  error: Error | null;
  onApprove: () => void;
  onClose: () => void;
}) {
  const only = request.only;
  const ready = {
    checking: false,
    ...readyItems(request.checks, readyScope(only)),
  };
  const problems = ready.mustFix.length;
  const email = emailOf(part);
  const paths = changedPaths(request.diff);
  // The first time an email goes live there's nothing of it to compare with: no list.
  const firstTime = email !== undefined && request.diff.added.includes(`templates/${email}`);
  // What goes live with an email: the Brand's or details' changes its request took along.
  const along = email === undefined ? [] : alongWords(paths.filter((path) => !part.owns(path)));
  // A review of someone else's changes opens with them in view.
  const [expanded, setExpanded] = useState(true);
  useEffect(() => setExpanded(true), [open]);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Approve and publish ${part.name}?`}
      description={PUBLISH_MEANS}
    >
      <DialogBody>
        <p className="mb-3 text-sm">
          <span className="font-medium">
            <Asker workspaceId={workspaceId} request={request} />
          </span>{" "}
          asked{" "}
          <time dateTime={request.createdAt} title={formatMoment(request.createdAt)}>
            {formatAgo(request.createdAt)}
          </time>
          .
        </p>
        {request.note && (
          <figure aria-label="Their note" className="mb-4 rounded-md bg-muted/60 px-3 py-2 text-sm">
            <figcaption className="text-xs font-medium text-muted-foreground">
              Their note
            </figcaption>
            <blockquote className="mt-0.5 break-words whitespace-pre-wrap">
              {request.note}
            </blockquote>
          </figure>
        )}
        <section aria-label="What goes live" className="mb-5 flex flex-col gap-2.5 text-sm">
          {firstTime ? (
            <p>
              <span className="font-medium">{part.name}</span> goes live for the first time.
            </p>
          ) : (
            <SeeWhatChanged
              summary={changeSummary(request.diff, paths) || "Nothing changes."}
              expanded={expanded}
              onExpanded={setExpanded}
            >
              <DiffView diff={request.diff} empty="Nothing changes." />
            </SeeWhatChanged>
          )}
          {along.length > 0 && (
            <p role="note" className="rounded-md bg-warning/10 px-3 py-2">
              <span className="font-medium">Also goes live: {listedWords(along)}.</span> Every live
              email that uses {along.length === 1 ? "it" : "them"} shows the change.
            </p>
          )}
        </section>
        {(email !== undefined || only === null || hasItems(ready)) && (
          <ReadyToSend workspaceId={workspaceId} ready={ready} onGo={onClose} />
        )}
        {error && (
          <div role="alert" className="mt-4 text-sm text-destructive">
            <p>Not published: {error.message}</p>
            {error instanceof ApiError && error.checks.length > 0 && (
              <CheckList checks={error.checks} className="mt-2" />
            )}
          </div>
        )}
      </DialogBody>
      <DialogFooter
        note={only ? publishes(part, only) : "Publishes every waiting change."}
        why={
          problems > 0
            ? `Fix ${String(problems)} ${problems === 1 ? "problem" : "problems"} to publish`
            : undefined
        }
      >
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button data-autofocus disabled={approving || problems > 0} onClick={onApprove}>
          {approving ? "Publishing…" : "Approve and publish"}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** A request for every draft (an agent's): it has no page of its own. */
const EVERY_CHANGE: PublishPart = {
  name: "every change",
  selection: { templates: [], theme: true, layout: true, details: true },
  owns: () => true,
  asks: (only) => only === null,
};

/**
 * "Waiting for you": on Emails, for Managers, the publish requests that wait for one of them.
 * One for an email, the Brand or the details opens where it's decided; one for every draft is
 * decided here. Nothing while none wait.
 */
export function WaitingForYou({ workspaceId }: { workspaceId: string }) {
  const isManager = useIsManager(workspaceId);
  const requests = useQuery(publishRequestsQuery(workspaceId));
  const templates = useQuery(templatesQuery(workspaceId));
  const sections = useQuery({ ...sectionsQuery(workspaceId), enabled: isManager });
  const [approved, setApproved] = useState<PublishResult>();
  const pending = (requests.data?.requests ?? []).filter((r) => r.status === "pending");
  const everything = pending.filter((request) => EVERY_CHANGE.asks(request.only));
  const parts = pending.filter((request) => !EVERY_CHANGE.asks(request.only));
  const nameOf = (key: string) => {
    const template = templates.data?.templates.find((t) => t.key === key);
    return template ? emailName(template) : templateTitle(key);
  };
  return (
    <>
      {isManager && pending.length > 0 && (
        <section
          aria-labelledby="waiting-for-you"
          className="mb-6 rounded-lg border bg-background shadow-xs"
        >
          <h2
            id="waiting-for-you"
            className="flex items-center gap-2 border-b px-4 py-2.5 text-sm font-semibold"
          >
            Waiting for you
            <span className="rounded-sm bg-warning/15 px-1.5 text-xs leading-5 font-medium text-warning tabular-nums">
              {pending.length}
            </span>
          </h2>
          {parts.length > 0 && (
            <ul className="flex flex-col divide-y">
              {parts.map((request) => {
                // A synced section's request names the section, and is decided on its page.
                const [section] = request.only?.sections ?? [];
                const [key] = section === undefined ? (request.only?.templates ?? []) : [];
                const what =
                  section !== undefined
                    ? (sections.data?.sections.find((s) => s.id === section)?.name ?? "A section")
                    : key !== undefined
                      ? nameOf(key)
                      : request.only?.theme
                        ? "Brand"
                        : WORKSPACE_DETAILS;
                return (
                  <li
                    key={request.requestId}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{what}</span>
                      <span className="text-muted-foreground">
                        {" · "}
                        <Asker workspaceId={workspaceId} request={request} /> asked{" "}
                        <time dateTime={request.createdAt} title={formatMoment(request.createdAt)}>
                          {formatAgo(request.createdAt)}
                        </time>
                      </span>
                    </span>
                    <ReviewLink
                      workspaceId={workspaceId}
                      template={key}
                      section={section}
                      page={request.only?.theme ? "theme" : "details"}
                    >
                      Review
                    </ReviewLink>
                  </li>
                );
              })}
            </ul>
          )}
          {everything.length > 0 && (
            <div className={cn("flex flex-col gap-2 p-3", parts.length > 0 && "border-t")}>
              {everything.map((request) => (
                <PartRequest
                  key={request.requestId}
                  workspaceId={workspaceId}
                  part={EVERY_CHANGE}
                  request={request}
                  onApproved={setApproved}
                />
              ))}
            </div>
          )}
        </section>
      )}
      {approved && (
        <PublishOutcome result={approved} error={null} onDismiss={() => setApproved(undefined)} />
      )}
    </>
  );
}

/** Where a request is decided: its section, its email, the Brand, or the details. */
function ReviewLink({
  workspaceId,
  template,
  section,
  page,
  children,
}: {
  workspaceId: string;
  template: string | undefined;
  section: string | undefined;
  page: "theme" | "details";
  children: string;
}) {
  const className =
    "inline-flex h-7 items-center rounded-md border px-2.5 text-xs font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/70";
  if (section !== undefined) {
    return (
      <Link
        to="/w/$workspaceId/sections/$sectionId"
        params={{ workspaceId, sectionId: section }}
        className={className}
      >
        {children}
      </Link>
    );
  }
  if (template !== undefined) {
    return (
      <Link
        to="/w/$workspaceId/templates/$key"
        params={{ workspaceId, key: template }}
        className={className}
      >
        {children}
      </Link>
    );
  }
  return (
    <Link
      to={page === "theme" ? "/w/$workspaceId/theme" : "/w/$workspaceId/details"}
      params={{ workspaceId }}
      className={className}
    >
      {children}
    </Link>
  );
}

/** How long a clean publish's confirmation stays before it goes by itself. */
const PUBLISHED_TOAST_MS = 8000;

/**
 * A publish's outcome, as a toast in the corner. A publish goes by itself, and says only that
 * it's live: the review listed its suggestions already. A refusal stays until dismissed,
 * because it lists what to fix.
 */
export function PublishOutcome({
  result,
  error,
  title: published = "Your changes are live",
  onDismiss,
}: {
  result: PublishResult | undefined;
  error: Error | null;
  /** What a publish says it did. */
  title?: string;
  onDismiss: () => void;
}) {
  const checks: VersionCheck[] = result ? [] : error instanceof ApiError ? error.checks : [];
  const done = Boolean(result);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  // Keyed on the result, not the callback, so re-renders don't restart the countdown.
  useEffect(() => {
    if (!done) return undefined;
    const timer = setTimeout(() => dismiss.current(), PUBLISHED_TOAST_MS);
    return () => clearTimeout(timer);
  }, [done, result]);
  if (!result && !error) return null;
  const errors = checks.filter((check) => check.level === "error").length;
  let title: string;
  if (result) {
    title = published;
  } else if (errors > 0) {
    // The list below says what's wrong; the title only counts it.
    title = `Not published: ${String(errors)} ${errors === 1 ? "problem" : "problems"} to fix`;
  } else {
    title = `Not published: ${error?.message ?? ""}`;
  }
  return (
    <Toast
      tone={result ? "success" : "destructive"}
      role={result ? "status" : "alert"}
      title={title}
      onDismiss={onDismiss}
    >
      {checks.length > 0 && <CheckList checks={checks} className="mt-2 max-h-64 overflow-y-auto" />}
    </Toast>
  );
}
