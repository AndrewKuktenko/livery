import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { setDeveloperPerson } from "../developer-mode.ts";
import { forgetSessionWorkspace } from "../last-workspace.ts";
import { queries } from "../queries.tsx";
import { dropEveryEdit, flushEveryEdit } from "../saving.tsx";
import { signOut } from "../session.ts";
import { setPerson } from "../telemetry.ts";

export interface SignOutProblem {
  message: string;
  /** An edit isn't saved: "Sign out anyway" drops it. */
  unsaved: boolean;
}

/**
 * Signing out, from wherever the person is: every unsaved edit on the page is stored first (it
 * says so if one can't be), then the session ends, and nothing made before it is sent or retried
 * afterwards, under whoever signs in next. A sign-out the API refuses says so: still signed in.
 */
export function useSignOut() {
  const navigate = useNavigate();
  const [problem, setProblem] = useState<SignOutProblem>();

  /** `force` signs out even if an edit can't be saved. */
  async function leave(force = false, search?: { redirect: string }) {
    setProblem(undefined);
    if (!force) {
      try {
        await flushEveryEdit();
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        setProblem({ message: `Your last edit isn't saved (${reason}).`, unsaved: true });
        return;
      }
    }
    try {
      await signOut();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setProblem({
        message: `Couldn't sign out: ${reason}. You're still signed in.`,
        unsaved: false,
      });
      return;
    }
    dropEveryEdit();
    setPerson(null);
    setDeveloperPerson(undefined);
    forgetSessionWorkspace();
    queries.clear();
    await navigate({ to: "/sign-in", ...(search && { search }) });
  }

  return { leave, problem, dismiss: () => setProblem(undefined) };
}

/** Why signing out didn't happen, with "Sign out anyway" when an edit is what's in the way. */
export function SignOutAlert({
  problem,
  onForce,
  onDismiss,
  className,
}: {
  problem: SignOutProblem | undefined;
  onForce: () => void;
  onDismiss: () => void;
  className?: string;
}) {
  if (!problem) return null;
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center gap-3 border-t border-destructive/30 bg-destructive/5 px-4 py-3 text-sm lg:px-6",
        className,
      )}
    >
      <span className="flex-1">{problem.message}</span>
      {problem.unsaved && (
        <Button variant="outline" size="xs" onClick={onForce}>
          Sign out anyway
        </Button>
      )}
      <Button variant="ghost" size="xs" onClick={onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}
