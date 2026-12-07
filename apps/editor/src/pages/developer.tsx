import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { InfoTip } from "@/components/ui/info-tip";
import { cn } from "@/lib/utils";
import { setDeveloperDetails, useDeveloperDetails } from "../developer-mode.ts";

/**
 * The "Show developer details" switch on Settings › Details (`DevelopersSection`); the You menu,
 * under the navigation, has it as one of its items (`YouMenu`). An email's Details dialog turns it on by its "Show keys for
 * developers". What it shows
 * (`hint`) is in the "i" beside it.
 */
export function DeveloperSwitch({
  className,
  hint,
  onTurnedOff,
}: {
  className?: string;
  hint?: ReactNode;
  /** After it's switched off: the shell leaves a developers' page for the nearest managers' one. */
  onTurnedOff?: () => void;
}) {
  const on = useDeveloperDetails();
  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={() => {
          setDeveloperDetails(!on);
          if (on) onTurnedOff?.();
        }}
        className="relative -my-1 inline-flex cursor-pointer items-center gap-2 rounded-sm py-1 text-left text-sm pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/70"
      >
        <span
          aria-hidden="true"
          className={cn(
            "relative inline-block h-4 w-7 shrink-0 rounded-full border transition-colors",
            on ? "border-primary bg-primary" : "border-field bg-muted",
          )}
        >
          <span
            className={cn(
              "absolute top-px size-3 rounded-full shadow-sm transition-[left] forced-colors:bg-[ButtonText]",
              on ? "left-[calc(100%-0.8125rem)] bg-background" : "left-px bg-foreground/60",
            )}
          />
        </span>
        Show developer details
      </button>
      {hint && <InfoTip about="Show developer details">{hint}</InfoTip>}
    </div>
  );
}

/**
 * Over a page for developers while developer details are off: it still works, and says what it
 * is. The switch itself is only in the You menu.
 */
export function DeveloperPageBanner({
  className,
  children = "It's for whoever connects your app to Livery. Nothing here changes how emails look.",
}: {
  className?: string;
  /** What the page is, after "Developer page." */
  children?: ReactNode;
}) {
  const on = useDeveloperDetails();
  if (on) return null;
  return (
    <div
      role="note"
      aria-label="Developer page"
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-dashed px-4 py-3 text-sm",
        className,
      )}
    >
      <span className="min-w-0 flex-1">
        <strong className="font-semibold">Developer page.</strong>{" "}
        <span className="text-muted-foreground">{children}</span>
      </span>
    </div>
  );
}

/**
 * "For developers" on Settings › Details, the tab Settings opens on, so the switch is where
 * people look for settings and not only under their name: the same switch, and the way to the
 * keys an app sends with.
 */
export function DevelopersSection({ workspaceId }: { workspaceId: string }) {
  return (
    <section
      aria-labelledby={`${workspaceId}-developers`}
      className="flex flex-col gap-3 rounded-lg border bg-background p-5 shadow-xs"
    >
      <h2 id={`${workspaceId}-developers`} className="text-sm font-semibold">
        For developers
      </h2>
      <DeveloperSwitch hint="What your developers' code needs: each email's and each field's key, the call that sends an email, and more Settings tabs. It's the same switch as under your name." />
      <Link
        to="/w/$workspaceId/keys"
        params={{ workspaceId }}
        className="self-start text-sm font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
      >
        Keys
      </Link>
    </section>
  );
}
