import { queryOptions, useQuery } from "@tanstack/react-query";
import { LoadFailed } from "@/components/load-failed";
import { Link } from "@tanstack/react-router";
import { useId, useState, type ReactNode } from "react";
import { CheckIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { api, call } from "../api.ts";
import {
  gettingStartedQuery,
  queryKeys,
  sendingQuery,
  templatesQuery,
  themeQuery,
  useRole,
  workspacesQuery,
} from "../data.ts";
import { queries } from "../queries.tsx";
import { NewEmailButton } from "./new-email.tsx";

interface Step {
  id: string;
  title: string;
  hint: string;
  done: boolean;
  optional?: boolean;
  action?: ReactNode;
}

// Anything the app sent, a test key's included, means sending is connected; tests people sent
// themselves from Livery's test sender, and sends that didn't go out, don't.
const anySentQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: [...queryKeys.sent(workspaceId), "any"],
    queryFn: async () => {
      const [live, test] = await Promise.all([
        call(api(workspaceId).v1.sent.$get({ query: { test: "false", limit: "100" } })),
        call(api(workspaceId).v1.sent.$get({ query: { test: "true", limit: "1" } })),
      ]);
      const delivered = live.emails.some((email) => !email.testSend && email.status === "sent");
      return delivered || test.emails.length > 0;
    },
  });

/**
 * Whether it's known if "Getting started" shows on Emails, from the same reads as the list
 * itself. What's under it waits for this, so it's drawn in its place and never jumps down.
 */
export function useGettingStartedSettled(workspaceId: string): boolean {
  const workspaces = useQuery(workspacesQuery);
  const role = useRole(workspaceId);
  const manager = role === "manager";
  const mine = useQuery({ ...gettingStartedQuery(workspaceId), enabled: role !== "viewer" });
  const templates = useQuery(templatesQuery(workspaceId));
  const theme = useQuery(themeQuery(workspaceId));
  const sending = useQuery({ ...sendingQuery(workspaceId), enabled: manager });
  const sent = useQuery({ ...anySentQuery(workspaceId), enabled: manager });
  if (role === undefined) return !workspaces.isPending;
  if (role === "viewer" || mine.data?.dismissed === true) return true;
  const read = [templates, theme, mine, ...(manager ? [sending, sent] : [])];
  return (
    read.some((query) => query.error && query.data === undefined) ||
    read.every((query) => query.data !== undefined)
  );
}

/**
 * "Getting started" on Emails: create an email, add your logo, connect sending (optional). The
 * email step ticks for what this person did (someone who joined a workspace with emails makes a
 * first change to one), and only once the workspace has an email of its own: the Account's common
 * emails, used as they are, don't count. The others tick for what the workspace has; the list goes once every step is
 * done, or when they dismiss it, which the API keeps for them on every device.
 */
export function GettingStarted({
  workspaceId,
  otherwise = null,
}: {
  workspaceId: string;
  /** What shows in its place when the list isn't for this person, was dismissed, or is done. */
  otherwise?: ReactNode;
}) {
  const id = useId();
  const role = useRole(workspaceId);
  const manager = role === "manager";
  // Read again on each visit: an email made or changed since ticks its step.
  const mine = useQuery({
    ...gettingStartedQuery(workspaceId),
    enabled: role !== "viewer",
    refetchOnMount: "always",
  });
  const [dismissedNow, setDismissedNow] = useState(false);
  const dismissed = dismissedNow || mine.data?.dismissed === true;
  const templates = useQuery(templatesQuery(workspaceId));
  const theme = useQuery(themeQuery(workspaceId));
  const sending = useQuery({ ...sendingQuery(workspaceId), enabled: manager });
  const sent = useQuery({ ...anySentQuery(workspaceId), enabled: manager });

  if (role === undefined) return null;
  if (role === "viewer" || dismissed) return otherwise;
  // A read that failed says so, with Try again: the steps come back once it's read.
  const failed = [templates, theme, mine, ...(manager ? [sending, sent] : [])].filter(
    (query) => query.error && query.data === undefined,
  );
  if (failed.length > 0) {
    return (
      <>
        <LoadFailed
          what="your getting-started steps"
          error={failed[0]!.error}
          onRetry={() => {
            for (const query of failed) void query.refetch();
          }}
          className="mb-6"
        />
        {otherwise}
      </>
    );
  }
  if (
    !templates.data ||
    !theme.data ||
    !mine.data ||
    (manager && (!sending.data || sent.data === undefined))
  ) {
    return null;
  }

  const link =
    "relative inline-flex h-8 items-center rounded-md border border-border bg-background px-3 text-xs font-medium whitespace-nowrap outline-none pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1.5 hover:border-foreground/20 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/70";
  // A step's one action, when it's a page away: drawn as the primary button it is.
  const primaryLink =
    "relative inline-flex h-8 items-center rounded-md bg-ink px-3 text-xs font-medium whitespace-nowrap text-ink-foreground pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1.5 forced-colors:border shadow-[var(--depth-button)] outline-none hover:bg-ink/85 focus-visible:ring-3 focus-visible:ring-ring/70";
  // Livery sends nothing until its operator switches built-in sending on: then sending needs
  // connecting, and it isn't optional.
  const liveryOff = sending.data?.method === "builtin" && sending.data.builtinSending === "off";
  const connected =
    sending.data !== undefined &&
    (sending.data.method !== "builtin" ||
      sending.data.connection !== null ||
      sending.data.accountConnection !== null ||
      sent.data === true);
  // The workspace's own emails: its own, and its versions of the Account's.
  const own = templates.data.templates.filter((template) => template.common?.mode !== "common");
  const steps: Step[] = [
    // Someone else's emails were here before them: their first step is a change of their own.
    own.length > 0 && !mine.data.editedAnEmail
      ? {
          id: "email",
          title: "Make your first change to an email",
          hint: "Open one of the emails below and change its words or look.",
          done: false,
        }
      : {
          id: "email",
          title: "Create your first email",
          hint: "Start from a blank email or a ready-made template.",
          done: own.length > 0,
          action: <NewEmailButton workspaceId={workspaceId} />,
        },
    {
      id: "logo",
      title: "Add your logo",
      hint: "It goes at the top of your emails, with your colours and font.",
      done: Boolean(theme.data.fields.logoUrl?.value),
      action: (
        // Straight to the logo on Brand, which opens the file picker (theme-page.tsx).
        <Link
          to="/w/$workspaceId/theme"
          params={{ workspaceId }}
          hash="field-logoUrl"
          className={primaryLink}
        >
          Upload logo
        </Link>
      ),
    },
    ...(manager
      ? [
          {
            id: "sending",
            title: "Connect your email provider",
            hint: liveryOff
              ? "Sending from Livery isn't switched on yet. Connect your own email provider to send your emails."
              : "Livery sends for you already. Connect your own email provider if you like.",
            done: connected,
            optional: !liveryOff,
            action: (
              <Link to="/w/$workspaceId/sending" params={{ workspaceId }} className={link}>
                Set up sending
              </Link>
            ),
          },
        ]
      : []),
  ];
  const done = steps.filter((step) => step.done).length;
  if (done === steps.length) return otherwise;

  function dismiss() {
    setDismissedNow(true);
    void call(api(workspaceId).v1["getting-started"].dismissed.$put())
      .then((answer) => queries.setQueryData(queryKeys.gettingStarted(workspaceId), answer))
      .catch(() => {
        // Gone for this visit; it comes back next time, to be dismissed again.
      });
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="mb-6 rounded-lg border bg-background shadow-xs"
    >
      <div className="flex items-start gap-3 border-b px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-title`} className="text-sm font-semibold">
            Getting started
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {done} of {steps.length} done
          </p>
        </div>
        <div
          aria-hidden
          className="mt-2 h-1.5 w-24 overflow-hidden rounded-full bg-muted max-sm:hidden"
        >
          <div
            className="h-full rounded-full bg-success transition-[width]"
            style={{ width: `${String((done / steps.length) * 100)}%` }}
          />
        </div>
        <Button size="xs" variant="ghost" onClick={dismiss}>
          Dismiss
        </Button>
      </div>
      <ol aria-label="Getting started steps" className="flex flex-col divide-y">
        {steps.map((step) => (
          <li
            key={step.id}
            aria-label={`${step.title}${step.done ? ", done" : ""}`}
            className="px-4 py-3"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span
                  aria-hidden
                  className={cn(
                    "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border",
                    step.done
                      ? "border-success bg-success text-primary-foreground"
                      : "border-foreground/25 bg-background",
                  )}
                >
                  {step.done && <CheckIcon className="size-3" />}
                </span>
                <div className="min-w-0">
                  <p
                    className={cn(
                      "text-sm font-medium",
                      step.done && "text-muted-foreground line-through decoration-foreground/30",
                    )}
                  >
                    {step.title}
                    {step.optional && (
                      <span className="ml-1.5 text-xs font-normal text-muted-foreground no-underline">
                        (optional)
                      </span>
                    )}
                  </p>
                  {!step.done && <p className="text-xs text-muted-foreground">{step.hint}</p>}
                </div>
              </div>
              {!step.done && step.action && (
                <div className="shrink-0 pl-8 sm:pl-0">{step.action}</div>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
