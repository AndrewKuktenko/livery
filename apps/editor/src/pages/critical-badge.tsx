import { InfoIcon, UsersIcon } from "@/components/icons";
import { POPOVER_PANEL, usePopover } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const CRITICAL_MEANS =
  "AI assistants and scripts can't publish this email on their own; a person must.";

/**
 * Marks a Critical Template: only people publish changes to its email. In a file of its own so
 * the Emails list can show it without loading the email's page and its designer.
 */
export function CriticalBadge({ plain = false }: { plain?: boolean }) {
  const { triggerProps, panelProps } = usePopover({ align: "start" });
  // Inside a link (the Templates list): a mark, its meaning said in words.
  if (plain) {
    return (
      <span
        title={CRITICAL_MEANS}
        className="inline-flex items-center gap-1 rounded-sm border border-foreground/10 bg-muted px-1.5 text-xs leading-5 font-medium text-foreground/75"
      >
        <UsersIcon aria-hidden className="size-3" />
        Publishing: people only
      </span>
    );
  }
  return (
    <>
      <button
        type="button"
        {...triggerProps}
        aria-label="Publishing: people only. What it means"
        className="inline-flex cursor-help items-center gap-1 rounded-sm border border-foreground/10 bg-muted px-1.5 text-xs leading-5 font-medium text-foreground/75 outline-none focus-visible:ring-3 focus-visible:ring-ring/70"
      >
        <UsersIcon aria-hidden className="size-3" />
        Publishing: people only
        <InfoIcon className="size-3" />
      </button>
      <div
        {...panelProps}
        role="tooltip"
        className={cn(POPOVER_PANEL, "w-72 p-3 text-xs leading-relaxed")}
      >
        <p>
          <strong className="font-semibold">Publishing: people only.</strong> {CRITICAL_MEANS}
        </p>
        <p className="mt-1.5 text-muted-foreground">
          They can still draft changes and ask a Manager to publish them. For emails such as a
          password reset.
        </p>
      </div>
    </>
  );
}
