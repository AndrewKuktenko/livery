import { useQuery } from "@tanstack/react-query";
import { LoadFailed } from "@/components/load-failed";
import { getRouteApi, Link, useRouter } from "@tanstack/react-router";
import type { Drafts } from "@livery/contract";
import { useEffect } from "react";
import { ChevronRightIcon, MailIcon } from "@/components/icons";
import { formatAgo, formatMoment } from "../dates.ts";
import { draftsQuery, templatesQuery, useRole } from "../data.ts";
import { useDeveloperDetails } from "../developer-mode.ts";
import { PageHeader } from "./page-header.tsx";
import { emailName } from "./template-title.ts";
import { ConfirmEmailBanner } from "./confirm-email.tsx";
import { GettingStarted, useGettingStartedSettled } from "./getting-started.tsx";
import { HeardFromQuestion } from "./heard-from.tsx";
import { DeclinedLine, useEmailRequestStates, WaitingForYou } from "./email-publish.tsx";
import { NewEmailButton } from "./new-email.tsx";
import { CommonMark } from "./common-copy.tsx";
import { CriticalBadge } from "./critical-badge.tsx";

const route = getRouteApi("/_signedIn/w/$workspaceId/");

/**
 * Fetches the email page's code once the list is drawn (`listed`) and the browser has nothing
 * else to do, so opening an email doesn't wait for it. This page itself loads without it.
 */
function useEmailPageWarm(listed: boolean): void {
  const router = useRouter();
  useEffect(() => {
    if (!listed) return undefined;
    const warm = () => {
      const page = router.routesById["/_signedIn/w/$workspaceId/templates/$key"];
      void page.options.component?.preload?.();
    };
    if (typeof window.requestIdleCallback === "function") {
      const idle = window.requestIdleCallback(warm, { timeout: 3000 });
      return () => window.cancelIdleCallback(idle);
    }
    const timer = setTimeout(warm, 300);
    return () => clearTimeout(timer);
  }, [listed, router]);
}

/** The Emails: each one by name, with whether its changes are live, and New email. */
export function WorkspaceHome() {
  const { workspaceId } = route.useParams();
  const templates = useQuery(templatesQuery(workspaceId));
  const drafts = useQuery(draftsQuery(workspaceId));
  const developer = useDeveloperDetails();
  const role = useRole(workspaceId);
  const requestState = useEmailRequestStates(workspaceId);
  // The emails wait until it's known whether "Getting started" shows above them.
  const settled = useGettingStartedSettled(workspaceId);
  const list = templates.data?.templates ?? [];
  // Without the drafts, whether each email is live isn't known: it isn't said.
  const draftsFailed = drafts.error !== null && !drafts.data;
  useEmailPageWarm(templates.isSuccess);
  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Emails"
        description={
          role === "editor"
            ? "Your workspace's emails. Open one to change it; a Manager makes your changes live."
            : role === "viewer"
              ? "Your workspace's emails. Open one to look at it, or send yourself a test."
              : "Design your emails here. Publish one to make its changes live."
        }
        actions={list.length > 0 ? <NewEmailButton workspaceId={workspaceId} /> : undefined}
      />
      <ConfirmEmailBanner />
      <WaitingForYou workspaceId={workspaceId} />
      <HeardFromQuestion workspaceId={workspaceId} />
      {/* With no email yet, "Create your first email" shows once: as Getting started's first
          step, or as the empty page when that list isn't shown. */}
      <GettingStarted
        workspaceId={workspaceId}
        otherwise={
          templates.data?.templates.length === 0 ? (
            <FirstEmail workspaceId={workspaceId} />
          ) : undefined
        }
      />
      {developer && (
        <p className="-mt-3 mb-5 text-xs text-muted-foreground">
          Emails your developers add from code show here too.{" "}
          <Link
            to="/w/$workspaceId/keys"
            params={{ workspaceId }}
            className="font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
          >
            Make a developer key
          </Link>
          , then{" "}
          <a
            href="https://github.com/AndrewKuktenko/livery/tree/main/packages/cli#readme"
            target="_blank"
            rel="noreferrer"
            className="font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
          >
            see the docs for livery push
          </a>
          .
        </p>
      )}
      {templates.error && !templates.data && (
        <LoadFailed
          what="your emails"
          error={templates.error}
          onRetry={() => void templates.refetch()}
          className="mb-4"
        />
      )}
      {draftsFailed && templates.data && list.length > 0 && (
        <LoadFailed
          what="which emails have changes"
          error={drafts.error}
          onRetry={() => void drafts.refetch()}
          className="mb-4"
        />
      )}
      {templates.data && list.length > 0 && settled && (
        <ul className="flex flex-col divide-y overflow-hidden rounded-lg border bg-background shadow-xs">
          {list.map((template) => {
            const { key, name, critical } = template;
            const state = statusOf(drafts.data, key);
            // Each email goes live on its own (docs/adr/0053): this one, when a publish took it.
            const notLive = drafts.data?.changes.added.includes(`templates/${key}`) ?? false;
            // Its newest request: waiting for a Manager, or declined as it is now.
            const asked = requestState(key, emailName({ key, name }));
            return (
              <li key={key}>
                <Link
                  to="/w/$workspaceId/templates/$key"
                  params={{ workspaceId, key }}
                  className="group flex items-center gap-4 px-4 py-3.5 outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/70 focus-visible:ring-inset"
                >
                  <span
                    aria-hidden
                    className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/[0.07] text-primary"
                  >
                    <MailIcon />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span
                        className="truncate text-sm font-medium"
                        title={developer ? `In your code: ${key}` : undefined}
                      >
                        {emailName({ key, name })}
                      </span>
                      {/* What only developers need: people-only publishing is a Template setting. */}
                      {critical && developer && <CriticalBadge plain />}
                      {/* An email from the Account (docs/adr/0060), and whether it was updated. */}
                      <CommonMark template={template} />
                    </span>
                    {asked?.state === "declined" && (
                      <DeclinedLine workspaceId={workspaceId} request={asked.request} />
                    )}
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-0.5 text-xs">
                    {!drafts.data ? null : asked?.state === "waiting" ? (
                      <span className="inline-flex items-center gap-1.5 rounded-sm bg-warning/10 px-2 py-0.5 font-medium whitespace-nowrap text-warning">
                        <span aria-hidden className="size-1.5 rounded-full bg-warning" />
                        {role === "manager" ? "Waiting for you" : "Waiting for a Manager"}
                      </span>
                    ) : asked?.state === "declined" ? (
                      <span className="inline-flex items-center gap-1.5 rounded-sm bg-muted px-2 py-0.5 font-medium whitespace-nowrap text-foreground">
                        <span
                          aria-hidden
                          className="size-1.5 rounded-full bg-muted-foreground/60"
                        />
                        Declined
                      </span>
                    ) : state.unpublished || notLive ? (
                      <span className="inline-flex items-center gap-1.5 rounded-sm bg-warning/10 px-2 py-0.5 font-medium whitespace-nowrap text-warning">
                        <span aria-hidden className="size-1.5 rounded-full bg-warning" />
                        {notLive ? "Not published yet" : "Unpublished changes"}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                        <span aria-hidden className="size-1.5 rounded-full bg-success" />
                        Live
                      </span>
                    )}
                    {state.edited && (
                      <time
                        dateTime={state.edited}
                        title={formatMoment(state.edited)}
                        className="text-muted-foreground"
                      >
                        edited {formatAgo(state.edited)}
                      </time>
                    )}
                  </span>
                  <ChevronRightIcon className="text-muted-foreground/80 transition-[color,translate] group-hover:translate-x-0.5 group-hover:text-foreground max-sm:hidden" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The empty Emails page: what to do first, with one button. */
function FirstEmail({ workspaceId }: { workspaceId: string }) {
  const role = useRole(workspaceId);
  return (
    <div className="flex flex-col items-center rounded-lg border border-dashed bg-background px-6 py-14 text-center">
      <span
        aria-hidden
        className="flex size-12 items-center justify-center rounded-full bg-primary/[0.08] text-primary"
      >
        <MailIcon className="size-6" />
      </span>
      <h2 className="mt-4 text-lg font-semibold tracking-tight">Create your first email</h2>
      <p className="mt-1.5 max-w-[46ch] text-sm text-muted-foreground">
        {role === "viewer"
          ? "There are no emails here yet. Once someone on your team creates one, it shows here."
          : "Start from a blank email or a ready-made template like Welcome or Receipt, then make it yours."}
      </p>
      <div className="mt-5">
        <NewEmailButton workspaceId={workspaceId} size="default" />
      </div>
    </div>
  );
}

/**
 * Whether a Template's own drafts (its Slots, its definition) differ from what's live, and when
 * they were last saved.
 */
function statusOf(
  drafts: Drafts | undefined,
  key: string,
): { unpublished: boolean; edited?: string } {
  if (!drafts) return { unpublished: false };
  const { added, changed, removed } = drafts.changes;
  const mine = (path: string) =>
    path === `templates/${key}` || path.startsWith(`templates/${key}/`);
  const paths = [...added, ...changed, ...removed].filter(mine);
  const times = paths.flatMap((path) => drafts.writers[path]?.at ?? []).toSorted();
  return { unpublished: paths.length > 0, edited: times.at(-1) };
}
