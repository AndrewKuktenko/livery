import type { SentEmail } from "@livery/contract";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useState } from "react";
import { EmailFrame } from "@/components/email-frame";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { SendIcon } from "@/components/icons";
import { Label, Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatAgo, formatMoment } from "../dates.ts";
import { sentEmailQuery, sentQuery, templatesQuery, useAppSends, useIsManager } from "../data.ts";
import { useDeveloperDetails } from "../developer-mode.ts";
import { emailName } from "./email-details.tsx";
import { Rendered, SendTest } from "./preview-pane.tsx";

const route = getRouteApi("/_signedIn/w/$workspaceId/sent");

/** Why an email didn't go out, as a manager reads it. The provider's own words follow. */
const REASONS: Record<string, string> = {
  delivery_failed: "Your email provider didn't accept it.",
  render_failed:
    "It couldn't be made from the fields your app sent. Ask your developers to check what your app sends.",
  no_provider_connection:
    "This workspace sends through your own email provider, and none is connected. A Manager can connect one in Settings › Sending.",
  no_sender_address:
    "There's no sender address in Brand, so your email provider can't send it. Add one in Brand.",
  sending_unavailable:
    "Livery couldn't send it: its own sending isn't working right now. Try again later, or a Manager can connect your own email provider in Settings › Sending.",
  daily_cap_reached:
    "Today's emails in your plan are used up. Sending starts again at midnight (UTC).",
  unverified_domain_cap_reached:
    "Today's 100 emails from Livery's address are used up. Send from your own domain, in Settings › Sending, to send more, or send tomorrow.",
  quota_reached:
    "This month's emails in your plan are used up. Sending starts again on the 1st of next month (UTC).",
  email_not_verified:
    "Your email isn't confirmed yet, so Livery didn't send it. Confirm it with the link Livery emailed you, then send again.",
  send_failed: "Livery's test sender couldn't send it. Try again in a minute.",
  sending_paused:
    "Livery's sending is paused for your account after too many bounces or complaints. Your account's owners have an email saying what to do next.",
  secrets_unavailable: "Your email provider's key needs entering again, in Settings › Sending.",
  smtp_host_not_allowed:
    "Your SMTP server's address isn't one Livery can reach. Check it in Settings › Sending.",
  smtp_host_unknown: "Your SMTP server's address wasn't found. Check it in Settings › Sending.",
  smtp_port_not_allowed:
    "Your SMTP server's port isn't a mail port. Check it in Settings › Sending.",
};

/** Why an email didn't go out, in a manager's words, from its code. */
export function sentReason(code: string): string {
  return REASONS[code] ?? "It wasn't sent.";
}

const STATUS: Record<SentEmail["status"], { label: string; className: string }> = {
  sent: { label: "Sent", className: "bg-success/10 text-success" },
  queued: { label: "Waiting", className: "bg-muted text-muted-foreground" },
  failed: { label: "Failed", className: "bg-destructive/10 text-destructive" },
  refused: { label: "Not sent", className: "bg-warning/10 text-warning" },
};

/**
 * Sent: what this workspace's app sent in the last 30 days (docs/adr/0052), and "From test keys",
 * where a test key's emails land instead of a real inbox, each one there to open. That tab shows
 * with developer details on, or once a test key sent something.
 */
export function SentPage() {
  const { workspaceId } = route.useParams();
  const { view } = route.useSearch();
  const test = view === "test";
  const sent = useInfiniteQuery(sentQuery(workspaceId, test));
  const fromTestKeys = useInfiniteQuery(sentQuery(workspaceId, true));
  const developer = useDeveloperDetails();
  const appSends = useAppSends(workspaceId);
  const tabs =
    test || developer || (fromTestKeys.data?.pages.some((page) => page.emails.length > 0) ?? false);
  const emails = sent.data?.pages.flatMap((page) => page.emails) ?? [];
  const [open, setOpen] = useState<SentEmail>();
  // Send a test, from the empty state: on the page, so it stays open once the test shows in the
  // list (and the empty state goes).
  const [testing, setTesting] = useState(false);
  const templates = useQuery(templatesQuery(workspaceId));
  /** What people call each email: its own name, else its key in words. */
  const nameOf = (key: string) =>
    emailName(templates.data?.templates.find((t) => t.key === key) ?? { key, name: null });

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <div>
        <div className="mb-1.5 flex items-center gap-2.5">
          <h1 className="text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">Sent</h1>
          <InfoTip about="Sent">
            {test
              ? "Open one to see it."
              : developer || appSends
                ? "Emails sent by your app, with Send on an email or as a test. After 30 days, who it went to is forgotten."
                : "Emails sent with Send on an email or as a test. After 30 days, who it went to is forgotten."}
          </InfoTip>
        </div>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          {test
            ? "Emails sent with a test key come here instead of going to anyone."
            : "Every email sent in the last 30 days, and whether it went out."}
        </p>
      </div>

      {tabs && (
        <nav aria-label="Sent or test" className="-mt-1 border-b">
          <ul className="-mb-px flex gap-1">
            {(
              [
                ["Sent", undefined],
                ["From test keys", "test"],
              ] as const
            ).map(([label, target]) => {
              const active = (target === "test") === test;
              return (
                <li key={label}>
                  <Link
                    to="/w/$workspaceId/sent"
                    params={{ workspaceId }}
                    search={target ? { view: target } : {}}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex border-b-2 border-transparent px-3 pt-1 pb-2.5 text-sm whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/70",
                      active && "border-primary font-medium text-foreground",
                    )}
                  >
                    {label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}

      {sent.error && (
        <p role="alert" className="text-sm text-destructive">
          Couldn't load what was sent: {sent.error.message}
        </p>
      )}
      {sent.isSuccess && emails.length === 0 && (
        <Empty workspaceId={workspaceId} test={test} onSendATest={() => setTesting(true)} />
      )}
      {emails.length > 0 && (
        <div className="overflow-hidden rounded-lg border">
          <div
            aria-hidden
            className="hidden grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_9rem_6.5rem] gap-4 border-b bg-canvas px-4 py-2 text-xs font-medium text-muted-foreground md:grid"
          >
            <span>Email</span>
            <span>To</span>
            <span>When</span>
            <span>Status</span>
          </div>
          <ul aria-label={test ? "From test keys" : "Sent emails"} className="divide-y">
            {emails.map((email) => (
              <SentRow
                key={email.sentId}
                email={email}
                name={nameOf(email.email)}
                onOpen={() => setOpen(email)}
              />
            ))}
          </ul>
        </div>
      )}
      {sent.hasNextPage && (
        <Button
          variant="outline"
          className="self-start"
          disabled={sent.isFetchingNextPage}
          onClick={() => void sent.fetchNextPage()}
        >
          {sent.isFetchingNextPage ? "Loading…" : "Show older"}
        </Button>
      )}
      <SendATest workspaceId={workspaceId} open={testing} onClose={() => setTesting(false)} />
      {open && (
        <OpenEmail
          workspaceId={workspaceId}
          email={open}
          name={nameOf(open.email)}
          onClose={() => setOpen(undefined)}
        />
      )}
    </div>
  );
}

function Empty({
  workspaceId,
  test,
  onSendATest,
}: {
  workspaceId: string;
  test: boolean;
  onSendATest: () => void;
}) {
  // Keys for an app are developers' business, or the business of whoever's app sends.
  const developer = useDeveloperDetails();
  const appSends = useAppSends(workspaceId);
  const manager = useIsManager(workspaceId) && (developer || appSends);
  if (test) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-10 text-center">
        <p className="font-medium">No test emails yet</p>
        <p className="max-w-md text-sm text-muted-foreground">
          When your app sends with a test key, the email shows up here, so you can see it without
          sending it to anyone.
        </p>
        {manager && (
          <Link
            to="/w/$workspaceId/keys"
            params={{ workspaceId }}
            className="mt-1 text-sm text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
          >
            Make a test key for your app
          </Link>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed px-6 py-10 text-center">
      <div className="flex flex-col gap-1.5">
        <p className="font-medium">Nothing sent in the last 30 days</p>
        <p className="max-w-md text-sm text-muted-foreground">
          Every email this workspace sends shows here.
        </p>
      </div>
      <SendATestButton workspaceId={workspaceId} onClick={onSendATest} />
      {manager && (
        <p className="text-xs text-muted-foreground">
          Sending from your own app?{" "}
          <Link
            to="/w/$workspaceId/keys"
            params={{ workspaceId }}
            className="font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
          >
            Make a key for your app
          </Link>
        </p>
      )}
    </div>
  );
}

/**
 * The empty Sent page's action: a test of one of the workspace's emails, to your own inbox, as
 * an email's Send test sends it. With no email yet, it goes to the Emails page to make one.
 */
function SendATestButton({ workspaceId, onClick }: { workspaceId: string; onClick: () => void }) {
  const templates = useQuery(templatesQuery(workspaceId));
  const list = templates.data?.templates ?? [];
  if (templates.isSuccess && list.length === 0) {
    return (
      <Link
        to="/w/$workspaceId"
        params={{ workspaceId }}
        className="inline-flex h-9 items-center rounded-md bg-ink px-4 text-sm font-medium text-ink-foreground hover:bg-ink/90"
      >
        Create your first email
      </Link>
    );
  }
  return (
    <Button onClick={onClick} disabled={list.length === 0}>
      <SendIcon className="size-3.5" />
      Send a test
    </Button>
  );
}

/** Send a test, for one of the workspace's emails; the test then shows in the list, marked Test. */
function SendATest({
  workspaceId,
  open,
  onClose,
}: {
  workspaceId: string;
  open: boolean;
  onClose: () => void;
}) {
  const templates = useQuery(templatesQuery(workspaceId));
  const list = templates.data?.templates ?? [];
  const [picked, setPicked] = useState<string>();
  const template = picked ?? list[0]?.key;
  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        title="Send a test"
        description="One of your emails as it is now, to you or someone in this workspace."
        className="w-[min(46rem,calc(100vw-2rem))]"
      >
        <DialogBody>
          {open && template && (
            <div className="flex flex-col gap-4">
              {list.length > 1 && (
                <div className="flex flex-col gap-1">
                  <Label htmlFor="send-a-test-email">Email</Label>
                  <Select
                    id="send-a-test-email"
                    className="w-64 max-w-full"
                    value={template}
                    onChange={(event) => setPicked(event.target.value)}
                  >
                    {list.map((email) => (
                      <option key={email.key} value={email.key}>
                        {emailName(email)}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              <SendTest
                key={template}
                workspaceId={workspaceId}
                template={template}
                locale={undefined}
              />
              <Rendered
                workspaceId={workspaceId}
                template={template}
                locale={undefined}
                view="Desktop"
                problems={false}
              />
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}

function SentRow({
  email,
  name: title,
  onOpen,
}: {
  email: SentEmail;
  name: string;
  onOpen: () => void;
}) {
  const developer = useDeveloperDetails();
  const status = STATUS[email.status];
  const reason = email.code ? sentReason(email.code) : undefined;
  const name = developer ? email.email : title;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 px-4 py-3 text-sm md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_9rem_6.5rem] md:items-center">
      <div className="order-1 min-w-0">
        {email.hasHtml ? (
          <button
            type="button"
            onClick={onOpen}
            className={cn(
              "max-w-full truncate rounded-sm text-left font-medium text-primary underline decoration-current/45 underline-offset-4 outline-none hover:decoration-current focus-visible:ring-3 focus-visible:ring-ring/70",
              developer && "font-mono text-[0.8125rem]",
            )}
            aria-label={`Open ${name} to ${email.to ?? "someone"}`}
          >
            {name}
          </button>
        ) : (
          <span
            className={cn("block truncate font-medium", developer && "font-mono text-[0.8125rem]")}
          >
            {name}
          </span>
        )}
        {(email.subject || email.testSend) && (
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {email.testSend && (
              <span
                title="A test someone sent to their own inbox"
                className="shrink-0 rounded-sm bg-muted px-1.5 leading-5 font-medium text-foreground/80"
              >
                Test
              </span>
            )}
            {/* A test's subject starts with [Test]: the label says so already. */}
            <span className="truncate">
              {email.testSend ? email.subject?.replace(/^\[Test\]\s*/, "") : email.subject}
            </span>
          </span>
        )}
      </div>
      <span className="order-3 truncate text-muted-foreground md:order-2 md:text-foreground">
        {email.to ?? "Forgotten after 30 days"}
      </span>
      <time
        dateTime={email.sentAt}
        title={formatMoment(email.sentAt)}
        className="order-4 justify-self-end text-xs text-muted-foreground md:order-3 md:justify-self-start md:text-sm"
      >
        {formatAgo(email.sentAt)}
      </time>
      <span
        className={cn(
          "order-2 self-start justify-self-end rounded-sm px-2 py-0.5 text-xs font-medium md:order-4 md:self-center md:justify-self-start",
          status.className,
        )}
      >
        {status.label}
      </span>
      {reason && (
        <p className="order-5 col-span-2 text-xs text-muted-foreground md:col-span-4">
          {reason}
          {email.reason && email.code === "delivery_failed" && (
            <span className="text-foreground/70"> It said: “{email.reason}”</span>
          )}
          {developer && email.reason && email.code !== "delivery_failed" && (
            <span className="font-mono text-[0.75rem]"> {email.reason}</span>
          )}
        </p>
      )}
    </li>
  );
}

/** An email a test key sent, as it would have arrived. */
function OpenEmail({
  workspaceId,
  email,
  name,
  onClose,
}: {
  workspaceId: string;
  email: SentEmail;
  name: string;
  onClose: () => void;
}) {
  const opened = useQuery(sentEmailQuery(workspaceId, email.sentId));
  const html = opened.data?.html;
  return (
    <Dialog
      open
      onClose={onClose}
      title={email.subject ?? name}
      description={`To ${email.to ?? "someone"}, ${formatMoment(email.sentAt)}. Sent with a test key, so it went to no one.`}
      className="w-[min(46rem,calc(100vw-2rem))]"
    >
      <div className="flex flex-col gap-4 p-5">
        {opened.error && (
          <p role="alert" className="text-sm text-destructive">
            {opened.error.message}
          </p>
        )}
        {html ? (
          <EmailFrame
            html={html}
            title={`The email to ${email.to ?? "someone"}`}
            className="w-full rounded-md border"
          />
        ) : (
          opened.isSuccess && (
            <p className="text-sm text-muted-foreground">
              This email is no longer kept: test emails are kept for 30 days.
            </p>
          )
        )}
        <Button data-autofocus variant="outline" className="self-end" onClick={onClose}>
          Close
        </Button>
      </div>
    </Dialog>
  );
}
