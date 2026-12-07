import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { MailIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatWait } from "../dates.ts";
import { api, call } from "../api.ts";
import { sessionQuery } from "../session.ts";

/** The API states its limits in seconds; "about an hour" reads better than "3594 seconds". */
export function readableWait(message: string): string {
  return message.replace(
    /in (\d+) seconds/,
    (_, seconds: string) => `in ${formatWait(Number(seconds))}`,
  );
}

/**
 * Emails the signed-in person the link that confirms their sign-in email (docs/adr/0086), to land
 * back on this page. Opening it in this browser proves the address and keeps their password.
 */
function useConfirmationLink() {
  return useMutation({
    mutationFn: () =>
      call(
        api().v1["email-confirmation"].$post({
          json: { redirect: `${window.location.pathname}${window.location.search}` },
        }),
      ),
  });
}

/**
 * Your sign-in email, not yet proven: a password sign-up proves nothing about it, so a test goes
 * to it, and Livery sends for you, once you've opened the link Livery emailed when you signed up
 * (docs/adr/0071, 0086). This sends it again; the link lands back on this page, and this notices
 * by itself (`onConfirmed`).
 */
export function ConfirmYourEmail({
  why,
  onSent,
  onConfirmed,
  className,
}: {
  /** What confirming lets you do, as the box's first line. */
  why: string;
  onSent?: () => void;
  onConfirmed?: () => void;
  className?: string;
}) {
  const [watching, setWatching] = useState(true);
  const session = useQuery({
    ...sessionQuery,
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: true,
    // A link is out since sign-up: look again now and then while this is on screen.
    refetchInterval: (query) =>
      watching && query.state.data?.user.emailVerified === false ? 3000 : false,
  });
  const email = session.data?.user.email;
  const confirmed = session.data?.user.emailVerified === true;
  // Said once, whatever `onConfirmed` is from one render to the next.
  const told = useRef(false);
  useEffect(() => {
    if (!confirmed || told.current) return;
    told.current = true;
    setWatching(false);
    onConfirmed?.();
  }, [confirmed, onConfirmed]);
  const link = useConfirmationLink();
  const send = () => link.mutate(undefined, { onSuccess: () => onSent?.() });
  if (!email) return null;
  return (
    <div
      className={cn(
        "flex w-full flex-col items-start gap-2 rounded-md border bg-canvas/60 p-3 text-sm",
        className,
      )}
    >
      {confirmed ? (
        <p role="status" className="text-success">
          Your email is confirmed.
        </p>
      ) : (
        <>
          {link.isSuccess ? (
            <p role="status">
              We sent a new link to {email}. Open it in this browser, and this updates by itself.
            </p>
          ) : (
            <p>
              {why} Open the link we emailed to {email}, in this browser.
            </p>
          )}
          <Button
            size={link.isSuccess ? "xs" : "sm"}
            variant={link.isSuccess ? "outline" : "default"}
            disabled={link.isPending}
            onClick={send}
          >
            {!link.isSuccess && <MailIcon className="size-3.5" />}
            {link.isPending ? "Sending…" : link.isSuccess ? "Send it again" : "Send the link again"}
          </Button>
        </>
      )}
      {link.error && (
        <p role="alert" className="text-xs text-destructive">
          {readableWait(link.error.message)}
        </p>
      )}
    </div>
  );
}

/**
 * On Emails, for someone who signed up with a password and hasn't opened the link yet: one quiet
 * line that says to, and sends it again. Nothing waits on it but sending.
 */
export function ConfirmEmailBanner() {
  const session = useQuery({
    ...sessionQuery,
    refetchOnWindowFocus: true,
    // The link is opened from the email, often in another tab: this goes by itself once it is.
    refetchInterval: (query) => (query.state.data?.user.emailVerified === false ? 5000 : false),
  });
  const link = useConfirmationLink();
  const user = session.data?.user;
  if (!user || user.emailVerified) return null;
  return (
    <div
      role="status"
      aria-label="Confirm your email"
      className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border bg-background px-4 py-2.5 text-sm"
    >
      <MailIcon className="size-4 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1 basis-64">
        {link.isSuccess
          ? "We sent a new link to "
          : "Confirm your email: open the link we sent to "}
        <span className="font-medium break-all">{user.email}</span>.{" "}
        <span className="text-muted-foreground">You need it to send tests and emails.</span>
      </p>
      <Button size="xs" variant="outline" disabled={link.isPending} onClick={() => link.mutate()}>
        {link.isPending ? "Sending…" : "Send it again"}
      </Button>
      {link.error && (
        <p role="alert" className="w-full text-xs text-destructive">
          {readableWait(link.error.message)}
        </p>
      )}
    </div>
  );
}
