import { useQuery } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { sendsFromQuery, themeQuery, useIsManager, useRole } from "../data.ts";
import { fromLine, realSender, senderNeedsFix, type RealSender } from "../sender.ts";

/**
 * Who recipients really see an email from, and where replies go, in every preview: built-in
 * sending's address from the API, the Brand's sender fields from its drafts (sender.ts). What's
 * missing says how to fix it, with a link to where it's fixed.
 */
export function useRealSender(workspaceId: string): RealSender | undefined {
  const from = useQuery(sendsFromQuery(workspaceId)).data;
  const fields = useQuery(themeQuery(workspaceId)).data?.fields;
  if (!from || !fields) return undefined;
  return realSender(from, {
    senderName: fields.senderName.value,
    senderAddress: fields.senderAddress.value,
    replyTo: fields.replyTo.value,
  });
}

/** A link to the Brand's Sender section, or for a Viewer, who can't change it, its name. */
function ToThemePage({ workspaceId, children }: { workspaceId: string; children: string }) {
  const role = useRole(workspaceId);
  // On Brand itself the link only moves down the page: it doesn't say "in Brand".
  const onBrand = useRouterState({
    select: (state) => /\/theme\/?$/.test(state.location.pathname),
  });
  if (role === "viewer") return <>A Manager can add one in Brand.</>;
  return (
    <Link
      to="/w/$workspaceId/theme"
      params={{ workspaceId }}
      hash="sender"
      resetScroll={false}
      className="font-medium whitespace-nowrap text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
    >
      {onBrand ? children.replace(/ in Brand$/, " below") : children}
    </Link>
  );
}

/** What's missing from who it's from, in words, with the link that fixes it; null when nothing. */
export function SenderFix({
  workspaceId,
  sender,
}: {
  workspaceId: string;
  sender: RealSender;
}): ReactNode {
  if (!sender.address) {
    return (
      <>
        Your emails need a sender address to go out.{" "}
        <ToThemePage workspaceId={workspaceId}>Add one in Brand</ToThemePage>
      </>
    );
  }
  if (sender.repliesUnread) {
    return (
      <>
        Replies go to Livery&apos;s address, where no one reads them.{" "}
        <ToThemePage workspaceId={workspaceId}>Add your address in Brand</ToThemePage>
      </>
    );
  }
  return null;
}

/** "Livery's address for your emails", with the way to your own domain for its Managers. */
function LiveryAddressNote({ workspaceId }: { workspaceId: string }) {
  const manager = useIsManager(workspaceId);
  return (
    <>
      Livery&apos;s address for your emails.{" "}
      {manager && (
        <Link
          to="/w/$workspaceId/sending/domain"
          params={{ workspaceId }}
          className="font-medium whitespace-nowrap text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
        >
          Send from your own address
        </Link>
      )}
    </>
  );
}

/**
 * Who the email comes from and where replies go, then its subject. The Brand's sender fields and
 * the way the Workspace sends change only these lines, not the email itself.
 */
export function Envelope({ workspaceId, subject }: { workspaceId: string; subject: string }) {
  const sender = useRealSender(workspaceId);
  const from = sender && fromLine(sender);
  // What's missing shows on its own line, under From or Replies, with the link that fixes it.
  const fix = sender && senderNeedsFix(sender) && (
    <p role="note" className="text-xs text-warning">
      <SenderFix workspaceId={workspaceId} sender={sender} />
    </p>
  );
  return (
    <dl
      aria-label="Who it's from"
      className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm"
    >
      {sender && (
        <>
          <dt className="text-muted-foreground">From</dt>
          <dd className="min-w-0">
            <p className="truncate">
              {from ?? <span className="text-muted-foreground">No sender address yet</span>}
            </p>
            {sender.liveryAddress && (
              <p className="text-xs text-muted-foreground">
                <LiveryAddressNote workspaceId={workspaceId} />
              </p>
            )}
            {!sender.address && fix}
          </dd>
          <dt className="text-muted-foreground">Replies</dt>
          <dd className="min-w-0">
            {sender.repliesUnread ? (
              fix
            ) : (
              <p className="truncate">
                {sender.replyTo
                  ? `to ${sender.replyTo}`
                  : from
                    ? `to the sender (${from})`
                    : "to the sender"}
              </p>
            )}
          </dd>
        </>
      )}
      <dt className="text-muted-foreground">Subject</dt>
      <dd>{subject}</dd>
    </dl>
  );
}
