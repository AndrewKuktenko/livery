import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A read that failed, said where its content would be, with Try again: never an empty list, a
 * blank page or a "Loading…" that stays.
 */
export function LoadFailed({
  what,
  error,
  onRetry,
  className,
}: {
  /** What couldn't be loaded, as the sentence says it: "your emails". */
  what: string;
  error: Error | null | undefined;
  onRetry: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-destructive",
        className,
      )}
    >
      <span className="min-w-0">
        Couldn't load {what}
        {error?.message ? `: ${error.message}` : "."}
      </span>
      <Button variant="outline" size="xs" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
