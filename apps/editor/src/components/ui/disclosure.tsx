import type { ReactNode } from "react";
import { ChevronRightIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

/**
 * The line that opens and closes a small `<details>` ("Advanced", "Plain text"): a drawn chevron
 * that turns as it opens, where the browser's own triangle would be, and a ring for the keyboard.
 */
export function DisclosureSummary({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <summary
      className={cn(
        // Taller to press than its words (24px, and 44px under a finger), taking no more room.
        "-my-1 flex w-fit cursor-pointer list-none items-center gap-1 rounded-sm py-1 text-muted-foreground pointer-coarse:-my-3 pointer-coarse:py-3 outline-none select-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/70 [&::-webkit-details-marker]:hidden [details[open]>&>svg]:rotate-90",
        className,
      )}
    >
      <ChevronRightIcon aria-hidden className="size-3.5 shrink-0 transition-transform" />
      {children}
    </summary>
  );
}
