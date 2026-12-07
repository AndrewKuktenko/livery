import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

/** A Copy button's state: just copied, the browser refused, or neither. */
export type CopyState = "copied" | "failed" | undefined;

/**
 * Copying to the clipboard, which the browser may refuse (no permission, a page that isn't
 * secure): a refusal is said, never an unhandled error behind a button that does nothing.
 * `resetMs` puts the button back after a while.
 */
export function useCopy(resetMs?: number): {
  state: CopyState;
  copy: (text: string) => void;
  reset: () => void;
} {
  const [state, setState] = useState<CopyState>();
  useEffect(() => {
    if (state === undefined || resetMs === undefined) return undefined;
    const timer = window.setTimeout(() => setState(undefined), resetMs);
    return () => window.clearTimeout(timer);
  }, [state, resetMs]);
  const copy = (text: string) => {
    setState(undefined);
    // No clipboard at all (an insecure page) throws at once: a refusal too.
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => setState("copied"),
        () => setState("failed"),
      );
  };
  return { state, copy, reset: () => setState(undefined) };
}

/** The button's words for `state`: "Copied", "Couldn't copy", or its own. */
export function copyLabel(state: CopyState, idle: string): string {
  return state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : idle;
}

/** Under a Copy button the browser refused: what to do instead. */
export function CopyProblem({ state, className }: { state: CopyState; className?: string }) {
  if (state !== "failed") return null;
  return (
    <p role="alert" className={cn("text-xs text-destructive", className)}>
      Your browser didn't let Livery copy it. Select it and copy it yourself.
    </p>
  );
}
