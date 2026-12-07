import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { formatAgo, formatMoment } from "../dates.ts";
import { accountAuditQuery } from "../data.ts";
import { useDeveloperDetails } from "../developer-mode.ts";
import { PageTitle, useAccountName } from "./account-area.tsx";

const route = getRouteApi("/_signedIn/a/$accountId/activity");

/** Writes about developers' keys (send and developer keys, and embed keys before ADR 0106). */
const DEVELOPER_PATH = /\/(embed-)?keys(\/|$)/;

/**
 * Account › Activity: what was done to the Account itself, newest first, each in a sentence
 * (docs/adr/0072, 0073), with who did it and when. A Workspace's own changes are in its own
 * Settings. For the Account's Owners and Admins, as the whole Account area is.
 */
export function AccountActivityPage() {
  const { accountId } = route.useParams();
  const accountName = useAccountName(accountId);
  const audit = useQuery(accountAuditQuery(accountId));
  const developer = useDeveloperDetails();
  const all = audit.data?.events ?? [];
  // Keys are the developers': their making and deleting shows with developer details on.
  const events = developer ? all : all.filter((event) => !DEVELOPER_PATH.test(event.path));
  const hidden = all.length - events.length;
  return (
    <div className="flex max-w-3xl flex-col">
      <PageTitle
        title="Activity"
        intro={`Changes to ${accountName || "your account"}, newest first.`}
        tip={
          developer
            ? "It lists new workspaces, people's roles, keys, sending, common emails and the account's Brand."
            : "It lists new workspaces, people's roles, sending, common emails and the account's Brand."
        }
      />
      {audit.error && (
        <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
          <span>Couldn't load the activity: {audit.error.message}</span>
          <Button variant="outline" size="xs" onClick={() => void audit.refetch()}>
            Try again
          </Button>
        </div>
      )}
      {audit.isPending && (
        <p aria-busy="true" className="text-sm text-muted-foreground">
          Loading…
        </p>
      )}
      {audit.isSuccess && all.length === 0 && (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          Nothing yet. When someone adds a workspace, changes a person's role or the account's
          sending, it shows here.
        </p>
      )}
      {events.length > 0 && (
        <ol
          aria-label="Activity"
          className="flex flex-col divide-y overflow-hidden rounded-lg border bg-background shadow-xs"
        >
          {events.map((event) => (
            <li key={event.eventId} className="flex flex-col gap-0.5 px-4 py-3 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <span className="font-medium">{event.summary}</span>
                <time
                  dateTime={event.at}
                  title={formatMoment(event.at)}
                  className="ml-auto text-xs text-muted-foreground tabular-nums"
                >
                  {formatAgo(event.at)}
                </time>
              </div>
              <span className="text-xs text-muted-foreground">
                {event.email ??
                  (event.keyId
                    ? developer
                      ? "A key"
                      : "Your developers' app"
                    : "Someone no longer here")}
              </span>
              {/* The request itself, for matching against the API's logs. */}
              {developer && (
                <code className="mt-0.5 bg-transparent px-0 font-mono text-[0.6875rem] break-all whitespace-normal text-muted-foreground">
                  {event.method} {event.path}
                </code>
              )}
            </li>
          ))}
        </ol>
      )}
      {hidden > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
          {hidden === 1
            ? "1 change your developers made to their own setup isn't listed."
            : `${String(hidden)} changes your developers made to their own setup aren't listed.`}
        </p>
      )}
    </div>
  );
}
