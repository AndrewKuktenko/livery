import type { ReactNode } from "react";
import { ChevronRightIcon } from "@/components/icons";
import { InfoTip } from "@/components/ui/info-tip";
import { cn } from "@/lib/utils";
import { cardFrame, type DesignTheme } from "./context.ts";

/**
 * The email's background and its card on the canvas, as one thing to select: a click on the page
 * around the card or on the card's own edge, or its entry in the empty Properties. What it shows
 * are the Brand's settings (the page's and the card's colours, the email's width, the card's
 * corners, border, padding and the space around it), so a change there reaches every email.
 */

/** What the designer calls it, wherever it's named. */
export const FRAME_NAME = "Email background and card";

/** The selection's ID: no block's (those are `el_…`). */
export const FRAME_ID = "@frame";

/** A page with a card on it. */
export function FrameIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinejoin="round"
    >
      <rect x="1.5" y="1.5" width="13" height="13" rx="2" />
      <rect x="4.5" y="4.5" width="7" height="7" rx="1" fill="currentColor" fillOpacity={0.18} />
    </svg>
  );
}

/**
 * Its entry where nothing is selected: by name, so nobody has to guess that the page around the
 * card can be clicked.
 */
export function FrameEntry({
  onSelect,
  compact = false,
  className,
}: {
  onSelect: () => void;
  /** One line, for above a phone's canvas. */
  compact?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "flex w-full cursor-pointer items-center gap-2.5 rounded-md border bg-background text-left outline-none hover:border-foreground/30 hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/70",
        compact ? "px-2.5 py-1.5 pointer-coarse:py-3" : "px-3 py-2.5",
        className,
      )}
    >
      <FrameIcon className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-medium">{FRAME_NAME}</span>
        {!compact && (
          <span className="text-xs text-muted-foreground">Colours, width, corners and spacing</span>
        )}
      </span>
      <ChevronRightIcon className="shrink-0 text-muted-foreground" />
    </button>
  );
}

/** Its Properties' heading, with whose settings they are in the "i" beside it. */
export function FrameHeading({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <h3 className="text-sm font-medium">{FRAME_NAME}</h3>
      <InfoTip about={FRAME_NAME}>{children}</InfoTip>
    </div>
  );
}

/** A CSS length in words: "16px" as "16 px". */
function pixels(css: string | undefined): string {
  return `${String(Number.parseFloat(css ?? "0") || 0)} px`;
}

/**
 * The settings as they are, where this designer can't change the Brand: each by the name Brand
 * has for it, and who can change them.
 */
export function FrameSummary({
  theme,
  whoChanges = "They're part of the Brand, which is set for you.",
}: {
  theme: DesignTheme;
  whoChanges?: string;
}) {
  const frame = cardFrame(theme);
  const page = theme.backgroundColor ?? "#f3f4f6";
  const corners = frame.corners.every((corner) => corner === frame.corners[0])
    ? pixels(frame.corners[0])
    : frame.corners.join(" ");
  const borderColour = /\s(\S+)$/.exec(frame.border ?? "")?.[1];
  return (
    <section aria-label={FRAME_NAME} className="flex flex-col gap-3">
      <FrameHeading>
        The page around your emails and the card they sit on. They're part of the Brand, so they're
        the same in every email.
      </FrameHeading>
      <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        {whoChanges}
      </p>
      <dl className="flex flex-col divide-y text-sm">
        <Row name="Background colour" value={<Colour value={page} />} />
        <Row name="Card colour" value={<Colour value={frame.colour} />} />
        <Row name="Email width" value={`${String(frame.width)} px`} />
        <Row name="Card corners" value={corners === "0 px" ? "Square" : corners} />
        <Row
          name="Card border"
          value={
            frame.borderWidth === 0 ? (
              "None"
            ) : (
              <span className="inline-flex items-center gap-2">
                {`${String(frame.borderWidth)} px`}
                {borderColour && <Colour value={borderColour} />}
              </span>
            )
          }
        />
        <Row
          name="Space inside the card, top and bottom"
          value={pixels(frame.padding?.[0] ?? "20px")}
        />
        <Row name="Space around the card" value={`${String(frame.margin)} px`} />
      </dl>
    </section>
  );
}

function Row({ name, value }: { name: string; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <dt className="min-w-0 text-muted-foreground">{name}</dt>
      <dd className="shrink-0 text-right font-medium">{value}</dd>
    </div>
  );
}

function Colour({ value }: { value: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        aria-hidden
        className="size-4 rounded-sm border border-foreground/15 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.4)]"
        style={{ backgroundColor: value }}
      />
      <span className="font-mono text-xs">{value}</span>
    </span>
  );
}
