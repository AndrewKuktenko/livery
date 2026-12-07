import { useQuery } from "@tanstack/react-query";
import { Navigate } from "@tanstack/react-router";
import { LoadFailed } from "@/components/load-failed";
import { accountsQuery, workspacesQuery } from "../data.ts";
import { sessionQuery } from "../session.ts";
import { AuthPage } from "./sign-in.tsx";
import { SignOutAlert, useSignOut } from "./sign-out.tsx";
import { lastWorkspace } from "../last-workspace.ts";

/**
 * Opens the Workspace used last in this browser (by this person), else the first: signing in goes
 * straight back to work, and the switcher moves to another. An Account's Owner or Admin with no
 * Workspace left lands in the Account area, to make one; anyone else is asked to get an invitation.
 */
export function Home() {
  const workspaces = useQuery(workspacesQuery);
  const accounts = useQuery(accountsQuery);
  const session = useQuery(sessionQuery);
  if (workspaces.isPending || accounts.isPending) return null;
  // Without the list of workspaces, or of accounts (which says where an Owner goes), nothing here
  // can be said: "ask for an invitation" would be wrong.
  if (workspaces.error) {
    return (
      <LoadFailed
        what="your workspaces"
        error={workspaces.error}
        onRetry={() => void workspaces.refetch()}
        className="p-6"
      />
    );
  }
  const list = workspaces.data.workspaces;
  const account = accounts.data?.accounts[0];
  const last = lastWorkspace(session.data?.user.email);
  const open = list.find((w) => w.workspaceId === last) ?? list[0];
  // With no Workspace, the Account says where to go (its area, or an invitation): unknown, say so.
  if (!open && accounts.error) {
    return (
      <LoadFailed
        what="your account"
        error={accounts.error}
        onRetry={() => void accounts.refetch()}
        className="p-6"
      />
    );
  }
  if (!open && account) {
    return <Navigate to="/a/$accountId" params={{ accountId: account.accountId }} replace />;
  }
  if (!open) return <NoWorkspace />;
  return <Navigate to="/w/$workspaceId" params={{ workspaceId: open.workspaceId }} replace />;
}

/**
 * Someone who works in no Workspace: they were removed, or their invitation hasn't been accepted.
 * Only an Account's Owners and Admins make Workspaces, so this says to ask for an invitation.
 * Whoever signed in at the wrong address can sign out from here.
 */
function NoWorkspace() {
  const session = useQuery(sessionQuery);
  const { leave, problem, dismiss } = useSignOut();

  return (
    <AuthPage
      title="You're not in a workspace yet"
      intro="Ask whoever uses Livery with you to invite you. Their invitation email has a link that brings you straight in."
    >
      <p className="text-sm text-muted-foreground">
        Signed in as <span className="text-foreground">{session.data?.user.email}</span>.{" "}
        <button
          type="button"
          className="cursor-pointer font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
          onClick={() => void leave()}
        >
          Sign out
        </button>
      </p>
      <SignOutAlert
        problem={problem}
        onForce={() => void leave(true)}
        onDismiss={dismiss}
        className="mt-4 rounded-md border px-3 lg:px-3"
      />
    </AuthPage>
  );
}
