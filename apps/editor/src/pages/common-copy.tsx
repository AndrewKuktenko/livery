import { DEFAULT_LOCALE, type Template } from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { EmailFrame } from "@/components/email-frame";
import { BuildingIcon, LockIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { cn } from "@/lib/utils";
import { api, call } from "../api.ts";
import { draftsQuery, previewQuery, queryKeys, useIsManager, useRole } from "../data.ts";
import { queries } from "../queries.tsx";
import { emailFields, useSaveGate, useSaving } from "../saving.tsx";
import { inWords } from "./check-list.tsx";

/**
 * The first edit to an email that uses the Account's: its save waits (`useSaveGate`) while a
 * dialog asks, once, whether to make it the Workspace's own version. `confirm` lets it and every
 * later edit through; `cancel` holds them back and calls `onCancel`, which puts them back.
 * While it asks, the page can't be left for another (the question stays in front), and the tab
 * asks before it closes, as with any edit not stored.
 */
function useFirstEdit(key: string, mode: "common" | "own" | undefined, onCancel: () => void) {
  const [asking, setAsking] = useState(false);
  const answer = useRef<{ promise: Promise<boolean>; resolve: (yes: boolean) => void }>(undefined);
  const confirmed = useRef(false);
  const modeNow = useRef(mode);
  modeNow.current = mode;
  // Back to the Account's email (Use theirs): the next edit asks again.
  useEffect(() => {
    if (mode === "common") confirmed.current = false;
  }, [mode]);
  const ours = emailFields(key);
  useSaveGate((field) => {
    if (!ours(field) || modeNow.current !== "common" || confirmed.current) return true;
    if (!answer.current) {
      let resolve!: (yes: boolean) => void;
      const promise = new Promise<boolean>((done) => {
        resolve = done;
      });
      answer.current = { promise, resolve };
      setAsking(true);
    }
    return answer.current.promise;
  });
  const settle = (yes: boolean) => {
    const waiting = answer.current;
    answer.current = undefined;
    setAsking(false);
    if (yes) confirmed.current = true;
    else onCancel();
    waiting?.resolve(yes);
  };
  useBlocker({ shouldBlockFn: () => asking, enableBeforeUnload: false });
  return { asking, confirm: () => settle(true), cancel: () => settle(false) };
}

/** The Account's newest version of a copy, as this Workspace would send it in `locale`. */
function theirsQuery(workspaceId: string, key: string, revision: number, locale: string) {
  return {
    queryKey: [...queryKeys.preview(workspaceId, key), "common", revision, locale],
    queryFn: () =>
      call(
        api(workspaceId).v1.templates[":key"].common.preview.$get({
          param: { key },
          query: locale === DEFAULT_LOCALE ? {} : { locale },
        }),
      ),
  };
}

/** After Use theirs or Keep mine: everything the email page shows of it, read again. */
async function refreshEmail(workspaceId: string, key: string) {
  await Promise.all([
    queries.invalidateQueries({ queryKey: queryKeys.templates(workspaceId) }),
    queries.invalidateQueries({ queryKey: queryKeys.slots(workspaceId, key) }),
    queries.invalidateQueries({ queryKey: queryKeys.bodyDesign(workspaceId, key) }),
    queries.invalidateQueries({ queryKey: queryKeys.preview(workspaceId, key) }),
    queries.invalidateQueries({ queryKey: queryKeys.drafts(workspaceId) }),
    queries.invalidateQueries({ queryKey: queryKeys.draftStatus(workspaceId) }),
    queries.invalidateQueries({ queryKey: queryKeys.versions(workspaceId) }),
  ]);
}

/**
 * An email from the Account (docs/adr/0060), said above its editor in plain words: "Using
 * <Account>'s email" while the Workspace uses it as it is, "Your version" once someone here
 * changed it, and, after the Account updates it, "Updated by <Account>" with Compare, Use theirs
 * and Keep mine. Going back to the Account's email is always there for a version of their own,
 * for whoever can publish. The first edit to the Account's email asks first, in a dialog over
 * the page (seen wherever the page is scrolled to): make it your own version, or discard the
 * change, which puts the edit back.
 * `onReplaced` starts the editors again from what's stored (Use theirs replaces the drafts).
 * Blocks the Account Locked (docs/adr/0067) are said too: they stay theirs in every version.
 * Compare shows both in the language open (`locale`), as the page does (docs/adr/0122).
 */
export function CommonCopyBar({
  workspaceId,
  template,
  onReplaced,
  locale = DEFAULT_LOCALE,
  otherLanguages = [],
}: {
  workspaceId: string;
  template: Template;
  onReplaced: () => void;
  /** The language the email is open in. */
  locale?: string;
  /**
   * The languages this copy has text in and the Account's email doesn't, by name: going back
   * takes that text away.
   */
  otherLanguages?: readonly string[];
}) {
  const common = template.common;
  const role = useRole(workspaceId);
  const manager = useIsManager(workspaceId);
  const drafts = useQuery(draftsQuery(workspaceId));
  const { flushAll, discard } = useSaving();
  const [open, setOpen] = useState<"compare" | "use">();
  // The first change here makes it the Workspace's own: read the email again once one is saved.
  const mode = common?.mode;
  const first = useFirstEdit(template.key, mode, () => {
    // Put back: the edits go, and the editors start again from the Account's email.
    discard(emailFields(template.key));
    onReplaced();
  });
  const savedAt = useRef(drafts.dataUpdatedAt);
  useEffect(() => {
    if (drafts.dataUpdatedAt === savedAt.current) return;
    savedAt.current = drafts.dataUpdatedAt;
    if (mode === "common") {
      void queries.invalidateQueries({ queryKey: queryKeys.templates(workspaceId) });
    }
  }, [drafts.dataUpdatedAt, mode, workspaceId]);

  const keep = useMutation({
    mutationFn: async () => {
      await call(
        api(workspaceId).v1.templates[":key"].common.keep.$post({ param: { key: template.key } }),
      );
      await queries.invalidateQueries({ queryKey: queryKeys.templates(workspaceId) });
    },
    onSuccess: () => setOpen(undefined),
  });
  const use = useMutation({
    mutationFn: async () => {
      // An edit still on its way would otherwise land after their version, and be mine again.
      await flushAll();
      await call(
        api(workspaceId).v1.templates[":key"].common.use.$post({ param: { key: template.key } }),
      );
      await refreshEmail(workspaceId, template.key);
    },
    onSuccess: () => {
      setOpen(undefined);
      onReplaced();
    },
  });

  if (!common) return null;
  const account = common.account;
  const canKeep = role !== undefined && role !== "viewer";
  const tone = common.updated ? "warning" : "plain";

  return (
    <section
      aria-label={`From ${account}`}
      className={cn(
        // Its rows (what it says, the lock, the buttons) line up beside the mark, at every width.
        "mb-5 flex items-start gap-x-3 rounded-lg border px-4 py-3 text-sm",
        tone === "warning" ? "border-warning/40 bg-warning/5" : "bg-canvas",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-md",
          tone === "warning" ? "bg-warning/15 text-warning" : "bg-primary/10 text-primary",
        )}
      >
        <BuildingIcon />
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-h-8 min-w-0 flex-1 basis-64 flex-col justify-center gap-0.5">
          {common.mode === "common" ? (
            <p className="flex items-center gap-1.5 font-medium">
              Using {account}'s email
              <InfoTip about={`Using ${account}'s email`}>
                It shows your logo, colours and fields. When {account} updates it, you get the
                update at once. Changing it makes it your own version; you're asked first.
              </InfoTip>
            </p>
          ) : common.updated ? (
            <>
              <p className="font-medium">Updated by {account}</p>
              <p className="text-muted-foreground">
                You have your own version of this email, so their update hasn't changed it. Compare
                them, then choose which to keep.
              </p>
            </>
          ) : (
            <>
              <p className="font-medium">Your version</p>
              <p className="text-muted-foreground">
                You changed {account}'s email for this workspace. Their updates won't replace yours.
              </p>
            </>
          )}
        </div>
        {common.locked.length > 0 && (
          <p className="flex basis-full items-center gap-1.5 text-xs text-muted-foreground">
            <LockIcon aria-hidden className="size-3.5 shrink-0" />
            {common.locked.length === 1
              ? `One block has a lock: ${account} keeps it the same in every workspace, so it can't be changed here.`
              : `${String(common.locked.length)} blocks have a lock: ${account} keeps them the same in every workspace, so they can't be changed here.`}
          </p>
        )}
        {common.mode === "own" && (
          <div className="flex flex-wrap items-center gap-2">
            {common.updated && (
              <>
                <Button size="sm" variant="outline" onClick={() => setOpen("compare")}>
                  Compare
                </Button>
                {canKeep && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={keep.isPending}
                    onClick={() => keep.mutate()}
                  >
                    {keep.isPending ? "Keeping…" : "Keep mine"}
                  </Button>
                )}
              </>
            )}
            {/* Always there for whoever can publish, with an update waiting or not. */}
            {manager && (
              <Button
                size="sm"
                variant={common.updated ? "default" : "outline"}
                onClick={() => setOpen("use")}
              >
                Go back to {account}'s email
              </Button>
            )}
          </div>
        )}
        {keep.error && (
          <p role="alert" className="basis-full text-sm text-destructive">
            {keep.error.message}
          </p>
        )}
      </div>
      {/* Answered with a button only: Escape or a stray click never throws the typing away. */}
      <Dialog
        open={common.mode === "common" && first.asking}
        onClose={() => undefined}
        closable={false}
        title="Make this your own version?"
        className="w-[min(28rem,calc(100vw-2rem))]"
      >
        <DialogBody>
          <p className="text-sm">
            Your change makes it this workspace's own email. {account}'s later updates won't replace
            it; you can go back to theirs at any time.
          </p>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={first.cancel}>
            Discard my change
          </Button>
          <Button onClick={first.confirm}>Make it my version</Button>
        </DialogFooter>
      </Dialog>
      <CompareDialog
        open={open === "compare"}
        workspaceId={workspaceId}
        template={template}
        locale={locale}
        onClose={() => setOpen(undefined)}
        actions={
          <>
            {canKeep && (
              <Button variant="outline" disabled={keep.isPending} onClick={() => keep.mutate()}>
                Keep mine
              </Button>
            )}
            {manager && (
              <Button disabled={use.isPending} onClick={() => use.mutate()}>
                {use.isPending ? "Switching…" : "Use theirs"}
              </Button>
            )}
          </>
        }
        error={use.error?.message ?? keep.error?.message}
      />
      <Dialog
        open={open === "use"}
        onClose={() => setOpen(undefined)}
        title={common.updated ? "Use their version?" : `Go back to ${account}'s email?`}
      >
        <DialogBody>
          <p className="text-sm">
            Your changes to this email are replaced by {account}'s version, with your logo, colours
            and fields, and it goes live at once. From then on you get their updates as they make
            them.
          </p>
          {otherLanguages.length > 0 && (
            // Text in a language the Account didn't write its email in (docs/adr/0122).
            <p className="mt-2 text-sm">
              Its {inAList(otherLanguages)} text goes too: {account}&apos;s email isn&apos;t written
              in {otherLanguages.length === 1 ? otherLanguages[0] : "them"}.
            </p>
          )}
          {use.error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {use.error.message}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(undefined)}>
            Cancel
          </Button>
          <Button data-autofocus disabled={use.isPending} onClick={() => use.mutate()}>
            {use.isPending ? "Switching…" : "Use theirs"}
          </Button>
        </DialogFooter>
      </Dialog>
    </section>
  );
}

/**
 * The Account's update beside the Workspace's own version, both as this Workspace sends them to
 * a reader in `locale`: an update to the French alone shows in French.
 */
function CompareDialog({
  open,
  workspaceId,
  template,
  locale,
  onClose,
  actions,
  error,
}: {
  open: boolean;
  workspaceId: string;
  template: Template;
  locale: string;
  onClose: () => void;
  actions: ReactNode;
  error: string | undefined;
}) {
  const common = template.common!;
  const theirs = useQuery({
    ...theirsQuery(workspaceId, template.key, common.revision, locale),
    enabled: open,
  });
  const mine = useQuery({
    ...previewQuery(workspaceId, template.key, locale),
    enabled: open,
  });
  const sides = [
    [`${common.account}'s update`, theirs, mine],
    ["Your version", mine, theirs],
  ] as const;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Compare with ${common.account}'s update`}
      description="Both show your logo, colours and fields, as your recipients would get them. What's different is highlighted."
      className="w-[min(72rem,calc(100vw-2rem))]"
    >
      <DialogBody>
        <div className="grid gap-4 sm:grid-cols-2">
          {sides.map(([title, query, other]) => (
            <section key={title} aria-label={title} className="flex min-w-0 flex-col gap-1.5">
              <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
              {query.data && (
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-sm">
                  {(
                    [
                      ["Subject", query.data.subject, other.data?.subject],
                      [
                        "Preview text",
                        previewTextOf(query.data),
                        other.data && previewTextOf(other.data),
                      ],
                    ] as const
                  ).map(([label, value, otherValue]) => {
                    const differs = otherValue !== undefined && otherValue !== value;
                    return (
                      <div key={label} className="contents">
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd
                          data-changed={differs || undefined}
                          className={cn(
                            "min-w-0 rounded-sm px-1 break-words",
                            differs && "bg-warning/20 font-medium",
                          )}
                        >
                          {value || <span className="text-muted-foreground">None</span>}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              )}
              <div className="overflow-hidden rounded-lg border bg-canvas p-2">
                {query.data ? (
                  <EmailFrame
                    title={`${title}: the email`}
                    html={
                      other.data
                        ? markDifferences(query.data.html, other.data.html)
                        : query.data.html
                    }
                  />
                ) : (
                  <p className="p-4 text-sm text-muted-foreground">
                    {query.error ? `Can't show it: ${inWords(query.error.message)}` : "Rendering…"}
                  </p>
                )}
              </div>
            </section>
          ))}
        </div>
        {error && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" className="mr-auto" onClick={onClose}>
          Close
        </Button>
        {actions}
      </DialogFooter>
    </Dialog>
  );
}

/** The preview text of either side: the Account's update, or this Workspace's own preview. */
function previewTextOf(email: { previewText: string } | { inbox: { previewText: string } }) {
  return "previewText" in email ? email.previewText : email.inbox.previewText;
}

/** The blocks whose words a comparison reads: the innermost of these with any text. */
const TEXT_BLOCKS = "p, h1, h2, h3, h4, h5, h6, li, a, td, div";

/**
 * `html` with what isn't in `other` highlighted: each text block whose words `other` doesn't
 * have, and each image it doesn't show. The email is parsed inert (DOMParser runs nothing).
 */
export function markDifferences(html: string, other: string): string {
  const ours = parseEmail(html);
  const theirs = parseEmail(other);
  const theirWords = new Set(textBlocks(theirs).map(wordsIn));
  const theirImages = new Set(
    [...theirs.querySelectorAll("img")].map((image) => image.getAttribute("src")),
  );
  let marked = 0;
  for (const block of textBlocks(ours)) {
    if (theirWords.has(wordsIn(block))) continue;
    mark(block);
    marked += 1;
  }
  for (const image of ours.querySelectorAll("img")) {
    if (theirImages.has(image.getAttribute("src"))) continue;
    mark(image);
    marked += 1;
  }
  if (marked === 0) return html;
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? "";
  return `${doctype}${ours.documentElement.outerHTML}`;
}

function parseEmail(source: string): Document {
  return new DOMParser().parseFromString(source, "text/html");
}

function wordsIn(element: Element): string {
  return (element.textContent ?? "").replaceAll(/\s+/g, " ").trim();
}

/** The innermost text blocks with any words. */
function textBlocks(doc: Document): Element[] {
  return [...doc.body.querySelectorAll(TEXT_BLOCKS)].filter(
    (element) =>
      wordsIn(element) !== "" &&
      ![...element.querySelectorAll(TEXT_BLOCKS)].some((inner) => wordsIn(inner) !== ""),
  );
}

/** Highlights an element the other side doesn't have. */
function mark(element: Element): void {
  element.setAttribute("data-changed", "");
  element.setAttribute(
    "style",
    `${element.getAttribute("style") ?? ""};background-color:#fff3bf;outline:2px solid #f2b705;outline-offset:1px`,
  );
}

/** A small mark for lists of emails: where an email comes from, and whether it was updated. */
export function CommonMark({ template }: { template: Template }) {
  const common = template.common;
  if (!common) return null;
  const text = common.updated
    ? `Updated by ${common.account}`
    : common.mode === "common"
      ? `From ${common.account}`
      : "Your version";
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1 truncate rounded-sm px-2 py-0.5 text-[0.6875rem] leading-4 font-medium",
        common.updated ? "bg-warning/15 text-warning" : "bg-primary/10 text-primary",
      )}
    >
      {text}
    </span>
  );
}

/** "French", "French and German", "French, German and Spanish". */
function inAList(names: readonly string[]): string {
  const [first = "", ...rest] = names;
  const last = rest.pop();
  return last === undefined ? first : `${[first, ...rest].join(", ")} and ${last}`;
}
