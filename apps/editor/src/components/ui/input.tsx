import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const field =
  // The edge is what says "type here" on a white card, so it's drawn at 3:1 against it (`--field`).
  // Under a finger its text is 16px (a phone zooms in on a smaller field) and it's 44px tall.
  "w-full rounded-md border border-field bg-background px-3 text-sm shadow-xs pointer-coarse:text-base transition-[border-color,box-shadow] outline-none placeholder:text-muted-foreground hover:border-foreground/60 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/15 disabled:opacity-60";

/** Locked fields are read-only: tinted, so they read as settled rather than broken. */
const editable = "read-only:bg-muted/60 read-only:text-foreground/80";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(field, editable, "h-9 pointer-coarse:h-11", className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(
        field,
        editable,
        "min-h-24 py-2 font-mono text-[0.8125rem] leading-relaxed",
        className,
      )}
      {...props}
    />
  );
}

/** A dropdown, its arrow drawn inset from the edge as the text is (index.css, `.select-arrow`). */
export function Select({ className, ...props }: ComponentProps<"select">) {
  return (
    <select
      className={cn(
        field,
        "select-arrow h-9 cursor-pointer appearance-none pr-9 pointer-coarse:h-11",
        className,
      )}
      {...props}
    />
  );
}

export function Label({ className, ...props }: ComponentProps<"label">) {
  return <label className={cn("text-sm font-medium", className)} {...props} />;
}
