import type { ReactNode } from "react";
import { InfoTip } from "@/components/ui/info-tip";
import { cn } from "@/lib/utils";

/**
 * Every page's title row: the title (with a badge beside it), one line saying what the page is
 * for (the rest of its help is `tip`, an "i" after the title), and the page's main action at the
 * right.
 */
export function PageHeader({
  title,
  titleAs,
  description,
  tip,
  badge,
  actions,
  mono,
  className,
}: {
  title: string;
  /** The title as something more than its words: an email's name, which a click renames. */
  titleAs?: ReactNode;
  description?: ReactNode;
  tip?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  mono?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("mb-6 flex flex-wrap items-start gap-x-6 gap-y-3", className)}>
      <div className="min-w-0 flex-1 basis-80">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <h1
            className={cn(
              "min-w-0 text-[1.375rem] leading-tight font-semibold tracking-[-0.02em] break-words",
              mono && "font-mono",
            )}
          >
            {titleAs ?? title}
          </h1>
          {tip && <InfoTip about={title}>{tip}</InfoTip>}
          {badge}
        </div>
        {description && (
          <div className="mt-1.5 max-w-[68ch] text-sm text-muted-foreground">{description}</div>
        )}
      </div>
      {actions && (
        <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}
