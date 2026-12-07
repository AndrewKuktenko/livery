import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  // A press changes only colour, nothing moves (.claude/design-sync.md). Under a finger (`pointer-coarse`) it's pressed from 44px of height, whatever its drawn size:
  // the `after` reaches past its top and bottom edges by what each size lacks.
  "relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow] outline-none focus-visible:ring-3 focus-visible:ring-ring/70 disabled:pointer-events-none disabled:opacity-60 pointer-coarse:after:absolute pointer-coarse:after:inset-x-0",
  {
    variants: {
      variant: {
        default:
          // Where the system draws its own colours a fill is gone, so an edge is drawn there.
          "bg-ink text-ink-foreground shadow-[var(--depth-button)] hover:bg-ink/85 forced-colors:border",
        outline:
          "border border-border bg-background shadow-xs hover:border-foreground/20 hover:bg-muted",
        destructive:
          "bg-destructive text-primary-foreground shadow-[var(--depth-button)] hover:bg-destructive/85 forced-colors:border",
        ghost: "text-foreground/80 hover:bg-muted hover:text-foreground",
        link: "text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current",
      },
      size: {
        default: "h-9 px-4 pointer-coarse:after:-inset-y-1",
        sm: "h-8 px-3 text-xs pointer-coarse:after:-inset-y-1.5",
        xs: "h-6 px-2 text-xs pointer-coarse:after:-inset-y-2.5",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

/**
 * One choice in a switch of a few (Desktop, Mobile, Inbox), as a Button's `className`: the chosen
 * one is a raised white thumb on the switch's tinted track (`rounded-lg bg-muted p-0.5`), as the
 * Brand page's and the keys' switches are.
 */
export const SEGMENT = {
  on: "bg-background text-foreground shadow-sm hover:bg-background",
  off: "text-muted-foreground hover:bg-transparent",
} as const;

export function Button({
  className,
  variant,
  size,
  type = "button",
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return (
    <button
      type={type}
      // The filled button is a dialog's main one: where its focus starts (dialog.tsx).
      data-variant={variant ?? "default"}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
