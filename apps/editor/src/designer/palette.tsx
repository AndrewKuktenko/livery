import type { ElementType } from "@livery/contract";
import type { ReactNode } from "react";

/**
 * What the palette and the canvas's "+" menu share, so both offer the same blocks under the same
 * names and marks. Their order is `PALETTE`, in model.ts.
 */

/** The palette's types for data-driven emails, folded under Advanced. */
export const ADVANCED: ReadonlySet<ElementType> = new Set(["html", "conditional", "repeat"]);

/** Advanced types offered only with developer details on. */
export const DEVELOPER_TYPES: ReadonlySet<ElementType> = new Set(["html", "repeat"]);

/** What the palette calls a type where its name alone wouldn't say what it does. */
export const PALETTE_LABELS: Partial<Record<ElementType, string>> = {
  repeat: "Repeat for each…",
};

/** Each Element type's mark in the palette, drawn on a 16 × 16 grid. */
export const ICONS: Record<ElementType, ReactNode> = {
  // A badge with a peak in it: the Brand's mark.
  logo: (
    <>
      <rect x="1.5" y="3.5" width="13" height="9" rx="2" />
      <path d="m4.5 10 2.25-3.25L8.5 9l1.25-1.5L11.5 10" />
    </>
  ),
  html: <path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3 7 13" />,
  text: <path d="M3 4h10M3 7h10M3 10h10M3 13h6" />,
  button: (
    <>
      <rect x="1.5" y="4.5" width="13" height="7" rx="2" />
      <path d="M5.5 8h5" />
    </>
  ),
  image: (
    <>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <circle cx="5.75" cy="6" r="1.25" />
      <path d="m2.5 12 3.5-3.5 2.5 2.5 2-2 3 3" />
    </>
  ),
  divider: <path d="M2 8h12" />,
  spacer: <path d="M8 2.5v11M5.5 5 8 2.5 10.5 5M5.5 11 8 13.5 10.5 11M3 8h1.5M11.5 8H13" />,
  // Three linked dots, as a share mark draws them.
  social: (
    <>
      <circle cx="4" cy="8" r="1.75" />
      <circle cx="12" cy="4" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <path d="m5.6 7.2 4.8-2.4M5.6 8.8l4.8 2.4" />
    </>
  ),
  // A filled band with lines of text inside it.
  section: (
    <>
      <rect x="1.5" y="3" width="13" height="10" rx="2" />
      <path d="M4.5 6.5h7M4.5 9.5h4.5" />
    </>
  ),
  columns: (
    <>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M8 2.5v11" />
    </>
  ),
  conditional: <path d="M5.5 6a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7M8 12.75v.25" />,
  // Two arrows chasing each other round: the same Elements again for each item.
  repeat: (
    <>
      <path d="M2.5 7.5V7a3 3 0 0 1 3-3h7.5M11 2l2 2-2 2" />
      <path d="M13.5 8.5V9a3 3 0 0 1-3 3H3M5 14l-2-2 2-2" />
    </>
  ),
  // Two arrows round a circle: kept the same everywhere it's used.
  synced: (
    <path d="M13 6a5.25 5.25 0 0 0-9.6-1.5M3 10a5.25 5.25 0 0 0 9.6 1.5M3 2.5v2.5h2.5M13 13.5V11h-2.5" />
  ),
};

/** A Saved section's mark, in the palette and the "+" menu: stacked blocks, a saved set of them. */
export function SectionIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className="size-4 shrink-0 text-muted-foreground"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="2" y="2.5" width="12" height="4.5" rx="1.25" />
      <rect x="2" y="9" width="12" height="4.5" rx="1.25" />
    </svg>
  );
}
