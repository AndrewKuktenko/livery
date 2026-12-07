import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** A toast in the corner. */
export function Toast({
  tone,
  role,
  title,
  children,
  onDismiss,
}: {
  tone: "success" | "destructive";
  role: "status" | "alert";
  title: string;
  children?: ReactNode;
  onDismiss: () => void;
}) {
  return (
    <div
      role={role}
      className={cn(
        "fixed right-4 bottom-4 z-40 w-[min(28rem,calc(100vw-2rem))] toast-in rounded-lg border bg-background p-4 shadow-lg",
        tone === "destructive" ? "border-destructive/40" : "border-success/40",
      )}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className={cn(
            "mt-1.5 size-2 shrink-0 rounded-full",
            tone === "destructive" ? "bg-destructive" : "bg-success",
          )}
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{title}</p>
          {children}
        </div>
        <Button variant="ghost" size="xs" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </div>
  );
}
