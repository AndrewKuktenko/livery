import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { workspacesQuery } from "../data.ts";
import { sessionQuery } from "../session.ts";
import { AuthPage } from "./sign-in.tsx";
import { SignOutAlert, useSignOut } from "./sign-out.tsx";

const HOME_LINK =
  "relative inline-flex h-9 w-full items-center justify-center rounded-md bg-ink px-4 text-sm font-medium text-ink-foreground pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1 forced-colors:border shadow-[var(--depth-button)] outline-none hover:bg-ink/85 focus-visible:ring-3 focus-visible:ring-ring/70";

/** An address that leads nowhere in Livery: said plainly, with the way back to work. */
export function NotFoundPage() {
  return (
    <AuthPage
      title="Page not found"
      intro="This address doesn't lead anywhere in Livery. It may be mistyped, or the page may have been removed."
    >
      <Link to="/" className={HOME_LINK}>
        Go to your emails
      </Link>
    </AuthPage>
  );
}

/**
 * A workspace's address opened by someone who isn't in it (removed from it, or signed in as
 * someone else): trying again can't work, so it offers the workspaces they do have.
 */
export function NoAccessPage({ workspaceId }: { workspaceId: string }) {
  const session = useQuery(sessionQuery);
  const workspaces = useQuery(workspacesQuery);
  const { leave, problem, dismiss } = useSignOut();
  const others = (workspaces.data?.workspaces ?? []).filter((w) => w.workspaceId !== workspaceId);
  return (
    <AuthPage
      title="You don't have access to this workspace"
      intro="You may have been taken off it, or the link is for someone else. Ask whoever invited you to add you again."
    >
      {others.length > 1 ? (
        <nav aria-label="Your workspaces" className="flex flex-col gap-2">
          <p className="text-sm font-medium">Your workspaces</p>
          <ul className="flex max-h-64 flex-col divide-y overflow-y-auto rounded-md border">
            {others.map((workspace) => (
              <li key={workspace.workspaceId}>
                <Link
                  to="/w/$workspaceId"
                  params={{ workspaceId: workspace.workspaceId }}
                  className="block truncate px-3 py-2 text-sm outline-none hover:bg-muted focus-visible:bg-muted focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
                >
                  {workspace.name}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : (
        <Link to="/" className={HOME_LINK}>
          {others[0] ? `Go to ${others[0].name}` : "Go to the start"}
        </Link>
      )}
      <p className="mt-5 text-sm text-muted-foreground">
        Signed in as <span className="text-foreground">{session.data?.user.email}</span>.{" "}
        <button
          type="button"
          className="cursor-pointer font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
          onClick={() => void leave()}
        >
          Sign out
        </button>
      </p>
      <SignOutAlert problem={problem} onForce={() => void leave(true)} onDismiss={dismiss} />
    </AuthPage>
  );
}
