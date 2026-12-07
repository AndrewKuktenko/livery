import type { Version } from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { EmailFrame } from "@/components/email-frame";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { api, ApiError, call } from "../api.ts";
import {
  draftsQuery,
  livePreviewQuery,
  useIsManager,
  versionPreviewQuery,
  versionsQuery,
} from "../data.ts";
import { formatMoment } from "../dates.ts";
import { queries } from "../queries.tsx";
import { useSaving } from "../saving.tsx";
import { ActorName } from "./actor-name.tsx";
import { CheckList, inWords } from "./check-list.tsx";
import { changedPaths, countChanges } from "./version-diff.tsx";
import { markDifferences } from "./common-copy.tsx";

/** The paths of a Version's diff that are one email's. */
function touches(version: Version, key: string): boolean {
  return [...version.diff.added, ...version.diff.changed, ...version.diff.removed].some(
    (path) => path === `templates/${key}` || path.startsWith(`templates/${key}/`),
  );
}

/**
 * An email's history (docs/adr/0053): each publish that changed it, newest first, the first one
 * what recipients get now. Each earlier one has Compare (it beside what's live) and, for
 * Managers, Go back, which publishes that version of this email again and nothing else.
 */
export function EmailHistory({
  workspaceId,
  template,
  name,
  open,
  onClose,
  onWentBack,
}: {
  workspaceId: string;
  template: string;
  name: string;
  open: boolean;
  onClose: () => void;
  /** After Go back: the email's drafts went back too, so its editors start again. */
  onWentBack: () => void;
}) {
  const versions = useQuery({ ...versionsQuery(workspaceId), enabled: open });
  const canGoBack = useIsManager(workspaceId);
  const [comparing, setComparing] = useState<Version>();
  const [going, setGoing] = useState<Version>();
  const [wentBack, setWentBack] = useState<string>();
  const entries = (versions.data?.versions ?? []).filter((version) => touches(version, template));
  // Removed in its newest publish: nothing of it is live.
  const live = entries[0]?.diff.removed.includes(`templates/${template}`) ? undefined : entries[0];
  return (
    <>
      <Dialog
        // Compare and Go back open over it, so it's still there after them.
        open={open}
        onClose={onClose}
        title={`${name}: history`}
        description="Each time this email was published. Compare one with what recipients get now, or go back to it."
      >
        <DialogBody>
          {wentBack && (
            <p role="status" className="mb-3 rounded-md bg-success/10 px-3 py-2 text-sm">
              {wentBack}
            </p>
          )}
          {versions.error && (
            <p role="alert" className="text-sm text-destructive">
              Couldn't read the history: {versions.error.message}
            </p>
          )}
          {versions.isSuccess && entries.length === 0 && (
            <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
              Not published yet. Once you publish this email, each version shows here.
            </p>
          )}
          <ol aria-label="Publishes of this email" className="flex flex-col divide-y text-sm">
            {entries.map((version) => {
              const isLive = version === live;
              const added = version.diff.added.includes(`templates/${template}`);
              const absent = version.diff.removed.includes(`templates/${template}`);
              return (
                <li
                  key={version.number}
                  aria-label={formatMoment(version.createdAt)}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3"
                >
                  <span
                    aria-hidden
                    className={
                      isLive
                        ? "size-2 shrink-0 rounded-full bg-success"
                        : "size-2 shrink-0 rounded-full bg-border"
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2">
                      <time dateTime={version.createdAt} className="font-medium">
                        {formatMoment(version.createdAt)}
                      </time>
                      {isLive && (
                        <span className="rounded-sm bg-success/10 px-1.5 text-xs leading-5 font-medium text-success">
                          Live now
                        </span>
                      )}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {version.rollbackTo !== null
                        ? "Went back to an earlier version"
                        : added
                          ? "First published"
                          : absent
                            ? "Taken out"
                            : "Changed"}{" "}
                      by <Author workspaceId={workspaceId} version={version} />
                    </span>
                  </span>
                  {!isLive && !absent && (
                    <span className="flex shrink-0 gap-2">
                      <Button size="xs" variant="outline" onClick={() => setComparing(version)}>
                        Compare
                      </Button>
                      {canGoBack && live && (
                        <Button size="xs" variant="outline" onClick={() => setGoing(version)}>
                          Go back
                        </Button>
                      )}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </DialogBody>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </Dialog>
      {comparing && (
        <CompareVersion
          workspaceId={workspaceId}
          template={template}
          name={name}
          version={comparing}
          onClose={() => setComparing(undefined)}
          onGoBack={
            canGoBack && live
              ? () => {
                  setGoing(comparing);
                  setComparing(undefined);
                }
              : undefined
          }
        />
      )}
      {going && (
        <GoBack
          workspaceId={workspaceId}
          template={template}
          name={name}
          version={going}
          onClose={() => setGoing(undefined)}
          onDone={() => {
            setWentBack(
              `${name} is back to how it was on ${formatMoment(going.createdAt)}. It's what's sent from now on.`,
            );
            setGoing(undefined);
            onWentBack();
          }}
        />
      )}
    </>
  );
}

function Author({ workspaceId, version }: { workspaceId: string; version: Version }) {
  const { author } = version;
  return (
    <ActorName
      workspaceId={workspaceId}
      memberId={author.id}
      keyId={author.keyId}
      assistantName={author.assistantName}
    />
  );
}

/** The email as `version` published it, beside what recipients get now. */
function CompareVersion({
  workspaceId,
  template,
  name,
  version,
  onClose,
  onGoBack,
}: {
  workspaceId: string;
  template: string;
  name: string;
  version: Version;
  onClose: () => void;
  onGoBack: (() => void) | undefined;
}) {
  const then = useQuery(versionPreviewQuery(workspaceId, template, version.number));
  const now = useQuery(livePreviewQuery(workspaceId, template));
  const sides = [
    [formatMoment(version.createdAt), then, now],
    ["Live now", now, then],
  ] as const;
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${name}: then and now`}
      description={`How this email was on ${formatMoment(version.createdAt)}, beside what recipients get now. What's different is highlighted.`}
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
                      ["Preview text", query.data.inbox.previewText, other.data?.inbox.previewText],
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
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
        {onGoBack && (
          <Button variant="outline" onClick={onGoBack}>
            Go back to this version
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}

/**
 * "Go back to how it was?": a Selected rollback of this email to `version`, with its drafts, so
 * the next publish doesn't bring the change back. Says what unpublished changes it replaces.
 */
function GoBack({
  workspaceId,
  template,
  name,
  version,
  onClose,
  onDone,
}: {
  workspaceId: string;
  template: string;
  name: string;
  version: Version;
  onClose: () => void;
  onDone: () => void;
}) {
  const drafts = useQuery(draftsQuery(workspaceId));
  const unpublished = drafts.data
    ? countChanges(
        drafts.data.changes,
        changedPaths(drafts.data.changes).filter(
          (path) => path === `templates/${template}` || path.startsWith(`templates/${template}/`),
        ),
      )
    : 0;
  const { flushAll } = useSaving();
  const goBack = useMutation({
    mutationFn: async () => {
      // An edit still on its way would otherwise land after going back, over the version.
      await flushAll();
      return call(
        api(workspaceId).v1.versions[":number"].rollback.$post({
          param: { number: String(version.number) },
          json: {
            only: {
              templates: [template],
              theme: false,
              layout: false,
              details: false,
            },
            resetDrafts: true,
          },
        }),
      );
    },
    onSuccess: async () => {
      // Its drafts went back too: every page of the email reads them again.
      await queries.invalidateQueries({ predicate: (query) => query.queryKey[1] === workspaceId });
      onDone();
    },
  });
  const checks = goBack.error instanceof ApiError ? goBack.error.checks : [];
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Go back to how ${name} was on ${formatMoment(version.createdAt)}?`}
      description="From now on, that version is what's sent. Your other emails and your Brand stay as they are."
    >
      <DialogBody>
        {unpublished > 0 ? (
          <p className="text-sm">
            <span className="font-medium">
              Your{" "}
              {unpublished === 1
                ? "unpublished change"
                : `${String(unpublished)} unpublished changes`}{" "}
              to this email {unpublished === 1 ? "is" : "are"} replaced.
            </span>{" "}
            Your draft goes back to that version too.
          </p>
        ) : (
          <p className="text-sm">Your draft goes back to that version too.</p>
        )}
        {goBack.error && (
          <div role="alert" className="mt-3 text-sm text-destructive">
            <p>Couldn't go back: {goBack.error.message}</p>
            {checks.length > 0 && <CheckList checks={checks} className="mt-2" />}
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button data-autofocus disabled={goBack.isPending} onClick={() => goBack.mutate()}>
          {goBack.isPending ? "Going back…" : "Go back"}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
