import type { InvitationLink } from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { api, ApiError, call } from "../api.ts";
import { queryKeys, workspacesQuery } from "../data.ts";
import { queries } from "../queries.tsx";
import { ROLE_WITH_ARTICLE } from "../roles.ts";
import { sessionQuery } from "../session.ts";
import { Agreement, AuthPage } from "./sign-in.tsx";

const route = getRouteApi("/invitations/$invitationId");

/**
 * Where an invitation email's link lands, signed in or not (docs/adr/0075). The link's secret,
 * after `#`, names who invited whom to which Workspace, and one click joins: it proves the
 * address as an emailed sign-in link would, signs this browser in as the invitee, and opens the
 * Workspace. Someone new to Livery gives their name first. Nothing happens until they click, so
 * a mail scanner that opens the link joins no one.
 */
export function InvitationPage() {
  const { invitationId } = route.useParams();
  // Read once: the router never sends the part after # anywhere.
  const [token] = useState(() => window.location.hash.slice(1));
  if (!token) return <SignedInInvitation invitationId={invitationId} />;
  return <LinkInvitation invitationId={invitationId} token={token} />;
}

function LinkInvitation({ invitationId, token }: { invitationId: string; token: string }) {
  const navigate = useNavigate();
  const invitation = useQuery({
    queryKey: queryKeys.invitationLink(invitationId),
    queryFn: () =>
      call(
        api().v1.invitations[":invitationId"].open.$post({
          param: { invitationId },
          json: { token },
        }),
      ),
    retry: false,
  });
  const join = useMutation({
    mutationFn: (name: string | undefined) =>
      call(
        api().v1.invitations[":invitationId"].join.$post({
          param: { invitationId },
          json: { token, ...(name ? { name } : {}) },
        }),
      ),
    onSuccess: async ({ workspaceId }) => {
      // Whoever was signed in here may have changed: everything is read again as the invitee.
      queries.clear();
      await queries.fetchQuery({ ...sessionQuery, staleTime: 0 });
      await navigate({ to: "/w/$workspaceId", params: { workspaceId }, replace: true });
    },
    onError: () => void invitation.refetch(),
  });

  if (invitation.isPending) return null;
  if (invitation.error) {
    const unknown = invitation.error instanceof ApiError && invitation.error.status === 404;
    return (
      <AuthPage
        title="This invitation link doesn't work"
        intro={
          unknown
            ? "It may have been cut short. Open the whole link from the invitation email again, or ask whoever invited you to send a new one."
            : "We couldn't read it just now."
        }
      >
        {!unknown && (
          <Button className="w-full" onClick={() => void invitation.refetch()}>
            Try again
          </Button>
        )}
        <SignInInstead />
      </AuthPage>
    );
  }
  const details = invitation.data;
  if (details.state !== "pending") return <ClosedInvitation details={details} />;
  return (
    <AuthPage title={`Join ${details.workspaceName}`} intro={<InvitedBy details={details} />}>
      <JoinForm details={details} joining={join} />
    </AuthPage>
  );
}

/** "Ana Ruiz (ana@stayline.com) invited you to Maple Court as a Manager." */
function InvitedBy({ details }: { details: InvitationLink }) {
  return (
    <>
      <span className="text-foreground">{details.inviter}</span> invited you to{" "}
      <span className="font-medium text-foreground">{details.workspaceName}</span> as{" "}
      {ROLE_WITH_ARTICLE[details.role]}.
    </>
  );
}

function JoinForm({
  details,
  joining,
}: {
  details: InvitationLink;
  joining: { mutate: (name: string | undefined) => void; isPending: boolean; error: Error | null };
}) {
  const id = useId();
  const [name, setName] = useState("");
  const someoneElse =
    details.signedInAs !== null && details.signedInAs.toLowerCase() !== details.email.toLowerCase();
  const signedIn = details.signedInAs !== null && !someoneElse;

  function submit(event: FormEvent) {
    event.preventDefault();
    joining.mutate(details.newPerson ? name.trim() : undefined);
  }

  return (
    <form onSubmit={submit} aria-label={`Join ${details.workspaceName}`} className="flex flex-col">
      {someoneElse && (
        <Note tone="warning">
          You're signed in as <strong className="font-medium">{details.signedInAs}</strong>. This
          invitation is for <strong className="font-medium">{details.email}</strong>: joining signs
          you in as them instead.
        </Note>
      )}
      {details.newPerson ? (
        <div className="mb-5 flex flex-col gap-1.5">
          <Label htmlFor={`${id}-name`}>Your name</Label>
          <Input
            id={`${id}-name`}
            autoComplete="name"
            autoFocus
            required
            maxLength={100}
            placeholder="For example: Ana Ruiz"
            aria-describedby={`${id}-name-hint`}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <p id={`${id}-name-hint`} className="text-xs text-muted-foreground">
            You'll use Livery as {details.email}. No password needed: when you sign in next time, we
            email you a link.
          </p>
        </div>
      ) : (
        !someoneElse && (
          <p className="mb-5 text-sm text-muted-foreground">
            {signedIn ? "You're signed in as" : "You'll be signed in as"}{" "}
            <span className="text-foreground">{details.email}</span>.
          </p>
        )
      )}
      {details.endsPassword && (
        <Note>
          Joining confirms this email address is yours. After that, you sign in with a link we email
          you, instead of a password.
        </Note>
      )}
      <Button
        type="submit"
        className="w-full"
        disabled={joining.isPending || (details.newPerson && !name.trim())}
      >
        {joining.isPending
          ? "Joining…"
          : details.newPerson && !name.trim()
            ? // Disabled until then, so the button itself says what it waits for.
              "Type your name to join"
            : `Join ${details.workspaceName}`}
      </Button>
      {joining.error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {joining.error.message}
        </p>
      )}
      {details.newPerson && <Agreement by="joining" />}
    </form>
  );
}

/** An invitation that was used, cancelled or has run out: what that means, and what to do. */
function ClosedInvitation({ details }: { details: InvitationLink }) {
  const navigate = useNavigate();
  const signedInAsInvitee = details.signedInAs?.toLowerCase() === details.email.toLowerCase();
  if (details.state === "accepted") {
    return (
      <AuthPage
        title={`You've joined ${details.workspaceName}`}
        intro={
          signedInAsInvitee
            ? "This invitation has already been used. Your workspace is ready."
            : `This invitation has already been used. Sign in as ${details.email} to open ${details.workspaceName}.`
        }
      >
        {signedInAsInvitee ? (
          <Button
            className="w-full"
            onClick={() =>
              void navigate({
                to: "/w/$workspaceId",
                params: { workspaceId: details.workspaceId },
              })
            }
          >
            Open {details.workspaceName}
          </Button>
        ) : (
          <Button
            className="w-full"
            onClick={() =>
              void navigate({ to: "/sign-in", search: { redirect: `/w/${details.workspaceId}` } })
            }
          >
            Sign in
          </Button>
        )}
      </AuthPage>
    );
  }
  return (
    <AuthPage
      title={
        details.state === "expired"
          ? "This invitation has expired"
          : "This invitation was cancelled"
      }
      intro={
        <>
          It was for <span className="font-medium text-foreground">{details.workspaceName}</span>.
          Ask <span className="text-foreground">{details.inviter}</span> to invite you again.
        </>
      }
    >
      <SignInInstead />
    </AuthPage>
  );
}

function Note({ tone, children }: { tone?: "warning"; children: ReactNode }) {
  return (
    <p
      className={
        tone === "warning"
          ? "mb-5 rounded-md border border-warning/40 bg-warning/5 px-3 py-2.5 text-sm"
          : "mb-5 rounded-md bg-muted/60 px-3 py-2.5 text-sm text-muted-foreground"
      }
    >
      {children}
    </p>
  );
}

function SignInInstead() {
  return (
    <p className="mt-6 text-sm text-muted-foreground">
      Already use Livery?{" "}
      <Link
        to="/sign-in"
        className="font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
      >
        Sign in
      </Link>
    </p>
  );
}

/**
 * A link without its secret: an invitation sent before links carried one, or a link cut short.
 * Signed in as its invitee with a proven address, they can still join here; anyone else is
 * asked to open the email's link.
 */
function SignedInInvitation({ invitationId }: { invitationId: string }) {
  const navigate = useNavigate();
  const session = useQuery(sessionQuery);
  const invitation = useQuery({
    queryKey: queryKeys.invitation(invitationId),
    queryFn: () => call(api().v1.invitations[":invitationId"].$get({ param: { invitationId } })),
    enabled: Boolean(session.data?.user.emailVerified),
    retry: false,
  });
  const accept = useMutation({
    mutationFn: () =>
      call(api().v1.invitations[":invitationId"].accept.$post({ param: { invitationId } })),
    onSuccess: async ({ workspaceId }) => {
      await queries.invalidateQueries(workspacesQuery);
      await navigate({ to: "/w/$workspaceId", params: { workspaceId } });
    },
  });
  if (session.isPending || invitation.isLoading) return null;
  const details = invitation.data;
  if (!details) {
    return (
      <AuthPage
        title="Open your invitation email"
        intro="This link is missing part of it. Open the whole link from the invitation email to join in one click."
      >
        <SignInInstead />
      </AuthPage>
    );
  }
  return (
    <AuthPage
      title={`Join ${details.workspaceName}`}
      intro={`You're invited as ${ROLE_WITH_ARTICLE[details.role]}.`}
    >
      <Button className="w-full" onClick={() => accept.mutate()} disabled={accept.isPending}>
        {accept.isPending ? "Joining…" : `Join ${details.workspaceName}`}
      </Button>
      {accept.error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {accept.error.message}
        </p>
      )}
    </AuthPage>
  );
}
