import type { Version } from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Select } from "@/components/ui/input";
import { api, call } from "../api.ts";
import { formatMoment } from "../dates.ts";
import { useIsManager, versionsQuery } from "../data.ts";
import { queries } from "../queries.tsx";
import { ActorName } from "./actor-name.tsx";
import { useEmailNames } from "./check-list.tsx";
import { DiffView, summarizeDiff } from "./version-diff.tsx";
import { LOOK_AND_FEEL } from "./workspace-shell.tsx";

const route = getRouteApi("/_signedIn/w/$workspaceId/versions");

/** Every publish and rollback, newest first, with who did it, when, and what changed. */
export function VersionsPage() {
  const { workspaceId } = route.useParams();
  const versions = useQuery(versionsQuery(workspaceId));
  const canRollBack = useIsManager(workspaceId);
  const [kept, setKept] = useState<number>();
  const list = versions.data?.versions ?? [];
  return (
    <div className="max-w-3xl">
      <div className="mb-1.5 flex items-center gap-2.5">
        <h1 className="text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">Versions</h1>
        <InfoTip about="Versions">
          Going back to an older version publishes it again as a new version. You can choose to
          reset your drafts to it too. Each email, the Brand and the workspace&apos;s fields publish
          from their own pages.
        </InfoTip>
      </div>
      <p className="mb-6 max-w-[68ch] text-sm text-muted-foreground">
        Every publish is a numbered version that never changes.
      </p>
      {kept !== undefined && (
        <p
          role="status"
          className="mb-4 rounded-md border border-warning/40 bg-warning/[0.06] px-3 py-2 text-sm"
        >
          Version {kept}'s content is live again, but your drafts still hold the changes you rolled
          back: the next publish puts them back. Undo them in the editor first, or roll back again
          with "Also reset drafts" on.
        </p>
      )}
      {versions.isSuccess && list.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Nothing published yet. Each publish shows here as a numbered version.
        </p>
      )}
      <ol className="flex flex-col gap-3">
        {list.map((version, index) => (
          <li key={version.number}>
            <VersionCard
              workspaceId={workspaceId}
              version={version}
              published={index === 0}
              next={(list[0]?.number ?? 0) + 1}
              canRollBack={canRollBack}
              onRolledBack={(reset) => setKept(reset ? undefined : version.number)}
            />
          </li>
        ))}
      </ol>
    </div>
  );
}

function VersionCard({
  workspaceId,
  version,
  published,
  next,
  canRollBack,
  onRolledBack,
}: {
  workspaceId: string;
  version: Version;
  published: boolean;
  next: number;
  canRollBack: boolean;
  onRolledBack: (reset: boolean) => void;
}) {
  const id = useId();
  const [confirming, setConfirming] = useState(false);
  // The first Version is the initial setup: always folded, said in one line.
  const initial = version.number === 1 && version.rollbackTo === null;
  // The live Version's changes show at once; older ones open on demand.
  const [open, setOpen] = useState(published && !initial);
  const [resetDrafts, setResetDrafts] = useState(true);
  const rollback = useMutation({
    mutationFn: () =>
      call(
        api(workspaceId).v1.versions[":number"].rollback.$post({
          param: { number: String(version.number) },
          json: { resetDrafts },
        }),
      ),
    onSuccess: async () => {
      setConfirming(false);
      onRolledBack(resetDrafts);
      // Resetting the drafts changes every page's values: refresh all of this Workspace.
      await queries.invalidateQueries({ predicate: (query) => query.queryKey[1] === workspaceId });
    },
  });
  const title = `Version ${String(version.number)}`;
  const changes =
    version.diff.added.length + version.diff.changed.length + version.diff.removed.length;
  return (
    <article
      aria-label={title}
      className="overflow-hidden rounded-lg border bg-background p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="font-semibold">{title}</h2>
        {published && (
          <span className="rounded-sm bg-success/10 px-1.5 text-xs leading-5 font-medium text-success">
            Live now
          </span>
        )}
        {version.rollbackTo !== null && (
          <span className="rounded-sm bg-muted px-1.5 text-xs leading-5 font-medium">
            Rolled back to Version {version.rollbackTo}
          </span>
        )}
        <span className="ml-auto text-sm text-muted-foreground max-sm:ml-0 max-sm:w-full">
          <ActorName
            workspaceId={workspaceId}
            memberId={version.author.id}
            keyId={version.author.keyId}
            assistantName={version.author.assistantName}
          />
          {" · "}
          <time dateTime={version.createdAt}>{formatMoment(version.createdAt)}</time>
        </span>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="text-muted-foreground">
          {changes === 0
            ? "No draft changes since the version before."
            : initial
              ? `Initial setup (${String(changes)} ${changes === 1 ? "change" : "changes"})`
              : summarizeDiff(version.diff)}
        </span>
        {changes > 0 && (
          <Button
            variant="outline"
            size="xs"
            aria-expanded={open}
            aria-controls={`${id}-changes`}
            onClick={() => setOpen(!open)}
          >
            {open ? "Hide changes" : "Show changes"}
          </Button>
        )}
      </div>
      {open && changes > 0 && (
        <div id={`${id}-changes`} className="mt-3 border-t pt-3">
          <DiffView diff={version.diff} />
        </div>
      )}

      {canRollBack && !published && !confirming && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <RestoreEmail workspaceId={workspaceId} version={version} />
          <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
            Roll back everything to {title}
          </Button>
        </div>
      )}
      {confirming && (
        <div
          role="alertdialog"
          aria-label={`Roll back to ${title}?`}
          className="mt-3 rounded-md border border-warning/40 bg-warning/5 p-3"
        >
          <p className="text-sm">
            This publishes all of {title}'s content again, every email and the {LOOK_AND_FEEL}, as
            Version {next}. From now on, it's what's sent. To bring back one email only, use Restore
            instead.
          </p>
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-primary"
              checked={resetDrafts}
              onChange={(event) => setResetDrafts(event.target.checked)}
              aria-describedby={`${id}-reset`}
            />
            <span>Also reset drafts to {title}</span>
          </label>
          <p id={`${id}-reset`} className="mt-1 ml-6 text-xs text-muted-foreground">
            {resetDrafts
              ? `The ${LOOK_AND_FEEL}, the emails' text and the footer lines go back to ${title}'s, so the next publish doesn't bring the change back. Edits made since, by anyone, are undone.`
              : "Your drafts stay as they are, so the next publish puts them live again, including what you're rolling back."}
          </p>
          {rollback.error && (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {rollback.error.message}
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <Button size="sm" onClick={() => rollback.mutate()} disabled={rollback.isPending}>
              {rollback.isPending ? "Rolling back…" : "Roll back"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setConfirming(false);
                rollback.reset();
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </article>
  );
}

/**
 * "Restore an email from Version N": one Template's text and design go back to that Version's,
 * as drafts, in every language. Nothing is published until someone publishes.
 */
function RestoreEmail({ workspaceId, version }: { workspaceId: string; version: Version }) {
  const nameOf = useEmailNames(workspaceId);
  const keys = [
    ...new Set(
      [...version.diff.added]
        .concat(version.diff.added, version.diff.changed, version.diff.removed)
        .flatMap((path) => {
          const [kind, key] = path.split("/");
          return kind === "templates" && key ? [key] : [];
        }),
    ),
  ].toSorted();
  const [picked, setPicked] = useState(keys[0] ?? "");
  const [done, setDone] = useState<string>();
  const restore = useMutation({
    mutationFn: (key: string) =>
      call(
        api(workspaceId).v1.templates[":key"].discard.$post({
          param: { key },
          json: { version: version.number },
        }),
      ),
    onSuccess: async (_, key) => {
      setDone(key);
      await queries.invalidateQueries({ predicate: (query) => query.queryKey[1] === workspaceId });
    },
  });
  if (keys.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        Version {version.number} changed no email, only what every email shares.
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        aria-label={`Email to restore from Version ${String(version.number)}`}
        className="h-8 w-56"
        value={picked}
        onChange={(event) => {
          setPicked(event.target.value);
          setDone(undefined);
        }}
      >
        {keys.map((key) => (
          <option key={key} value={key}>
            {nameOf(key)}
          </option>
        ))}
      </Select>
      <InfoTip about={`Emails to restore from Version ${String(version.number)}`}>
        Only the emails Version {version.number} changed are listed: the others were the same as in
        the version before it.
      </InfoTip>
      <Button
        variant="outline"
        size="sm"
        disabled={!picked || restore.isPending}
        onClick={() => restore.mutate(picked)}
      >
        {restore.isPending
          ? "Restoring…"
          : `Restore this email from Version ${String(version.number)}`}
      </Button>
      {done && (
        <p role="status" className="w-full text-xs text-success">
          {nameOf(done)} is back to Version {version.number} as a draft. Publish to make it live.
        </p>
      )}
      {restore.error && (
        <p role="alert" className="w-full text-xs text-destructive">
          {restore.error.message}
        </p>
      )}
    </div>
  );
}
