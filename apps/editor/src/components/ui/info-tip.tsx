import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** What a person can Tab to or press inside the help: a link, mostly. */
const INTERACTIVE = "a[href], button, input, select, textarea, [tabindex]";

/**
 * A small "i" button beside the thing it explains: its help opens on hover, on keyboard focus and
 * on a tap or click (which keeps it open until the next one, Escape, or a press elsewhere). The
 * help is the button's description, so a screen reader says it with the button's name.
 *
 * A press inside the help keeps it open too, so its words can be selected. Help with a link in it
 * is a named group the button opens rather than a tooltip: Tab goes from the button into it, and
 * it closes once the focus has left both. Escape closes help that was pressed open or has the
 * focus, and nothing else then; help only hovered leaves Escape to the dialog around it.
 *
 * `id` names the help itself, for a field to point its `aria-describedby` at.
 *
 * Help that a person can do without goes here; what they must read before acting (an error, a
 * consequence, an empty state) stays on the page.
 */
export function InfoTip({
  about,
  children,
  className,
  id: given,
  side = "below",
}: {
  /** What it explains, for the button's name: "About Blocks". */
  about: string;
  children: ReactNode;
  className?: string;
  /** The help's own id: the field it explains is described by it. */
  id?: string;
  /**
   * Where the help opens. `beside`, for a label right above its field in a dialog: to the right
   * of the button, or above it where there's no room, and inside the dialog either way, so it
   * neither covers the field under the label nor hangs off the dialog's edge.
   */
  side?: "below" | "beside";
}) {
  const name = `About ${about}`;
  const own = useId();
  const id = given ?? own;
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  // With a link in it, it's more than a tooltip may hold.
  const [interactive, setInteractive] = useState(false);
  useEffect(() => {
    setInteractive(panel.current?.querySelector(INTERACTIVE) != null);
  });
  // Opened by a click or tap: it stays when the pointer leaves.
  const pinned = useRef(false);
  const leaving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const show = useCallback(() => {
    clearTimeout(leaving.current);
    setOpen(true);
  }, []);
  const hide = useCallback(() => {
    clearTimeout(leaving.current);
    pinned.current = false;
    setOpen(false);
  }, []);
  /** The pointer left: closed in a moment, unless it reaches the help itself (to select it). */
  const leave = useCallback(() => {
    if (pinned.current) return;
    clearTimeout(leaving.current);
    leaving.current = setTimeout(() => setOpen(false), 120);
  }, []);
  useEffect(() => () => clearTimeout(leaving.current), []);

  const place = useCallback(() => {
    const anchor = button.current;
    const element = panel.current;
    if (!anchor || !element) return;
    const rect = anchor.getBoundingClientRect();
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const gap = 6;
    const margin = 8;
    const centred = rect.left + rect.width / 2 - width / 2;
    if (side === "beside") {
      // Inside the dialog it's in (else the window): right of the button, its last line level
      // with it, so longer help grows upwards, away from the field.
      const around = anchor.closest("dialog")?.getBoundingClientRect();
      const minLeft = Math.max(margin, (around?.left ?? 0) + margin);
      const maxRight = Math.min(window.innerWidth, around?.right ?? window.innerWidth) - margin;
      const right = rect.right + gap;
      if (right + width <= maxRight) {
        element.style.left = `${String(right)}px`;
        element.style.top = `${String(Math.max(margin, rect.bottom - height))}px`;
        return;
      }
      // No room beside it (a phone): above the button, clear of the field under the label.
      const above = rect.top - gap - height;
      element.style.left = `${String(Math.max(minLeft, Math.min(centred, maxRight - width)))}px`;
      element.style.top = `${String(above >= margin ? above : rect.bottom + gap)}px`;
      return;
    }
    // Under the button, centred on it, and inside the window whatever its width.
    const left = Math.max(margin, Math.min(centred, window.innerWidth - width - margin));
    const below = rect.bottom + gap;
    const fitsBelow = below + height <= window.innerHeight - margin;
    const top = fitsBelow ? below : Math.max(margin, rect.top - gap - height);
    element.style.left = `${String(left)}px`;
    element.style.top = `${String(top)}px`;
  }, [side]);

  useEffect(() => {
    const element = panel.current;
    if (!element) return undefined;
    if (!open) {
      if (element.matches(":popover-open")) element.hidePopover();
      return undefined;
    }
    if (!element.matches(":popover-open")) element.showPopover();
    place();
    const onMove = () => place();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Pressed open, or with the focus: Escape closes the help only, not the dialog or menu
      // it's in. Only hovered, it closes with whatever Escape closes.
      const focus = document.activeElement;
      if (pinned.current || button.current === focus || element.contains(focus)) {
        event.preventDefault();
        event.stopPropagation();
      }
      hide();
    };
    const onPress = (event: PointerEvent) => {
      const target = event.target as Node;
      if (button.current?.contains(target) || element.contains(target)) return;
      hide();
    };
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPress, true);
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPress, true);
    };
  }, [open, place, hide]);

  return (
    <span className={cn("inline-flex shrink-0 align-middle", className)}>
      <button
        ref={button}
        type="button"
        // Never where a dialog's focus starts: focusing it opens the help.
        data-info-tip
        aria-label={name}
        aria-describedby={id}
        aria-expanded={open}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") show();
        }}
        onPointerLeave={leave}
        onFocus={show}
        onBlur={(event) => {
          // A press in the help (to select its words) takes the focus off the button: it stays.
          if (pinned.current || panel.current?.contains(event.relatedTarget)) return;
          hide();
        }}
        onClick={(event) => {
          // Beside a label or in a summary, the press is the help's alone.
          event.preventDefault();
          event.stopPropagation();
          if (pinned.current) hide();
          else {
            pinned.current = true;
            show();
          }
        }}
        className="relative inline-flex size-4 cursor-help items-center justify-center rounded-full text-muted-foreground/80 outline-none after:absolute after:-inset-1.5 hover:text-foreground pointer-coarse:after:-inset-3.5 focus-visible:text-foreground focus-visible:ring-3 focus-visible:ring-ring/70 aria-expanded:text-primary"
      >
        <svg
          aria-hidden
          viewBox="0 0 16 16"
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.4}
          strokeLinecap="round"
        >
          <circle cx="8" cy="8" r="6.25" />
          <path d="M8 7.25v3.75" />
          <path d="M8 4.9v.1" strokeWidth={1.8} />
        </svg>
      </button>
      <span
        ref={panel}
        id={id}
        role={interactive ? "group" : "tooltip"}
        aria-label={interactive ? name : undefined}
        popover="manual"
        onPointerEnter={() => clearTimeout(leaving.current)}
        onPointerLeave={leave}
        onPointerDown={() => {
          // Pressed, to select its words or follow its link: open until a press elsewhere.
          clearTimeout(leaving.current);
          pinned.current = true;
        }}
        onBlur={(event) => {
          // The focus left its link for somewhere else on the page: closed behind it.
          const to = event.relatedTarget;
          if (to === null || panel.current?.contains(to) || button.current?.contains(to)) return;
          hide();
        }}
        // In the top layer, but still its parent's child: a heading's capitals stop here.
        className="fixed inset-auto m-0 w-max max-w-[min(18rem,calc(100vw-1rem))] rounded-lg border bg-background px-3 py-2 text-left font-sans text-xs leading-relaxed font-normal tracking-normal whitespace-normal text-foreground normal-case shadow-lg"
      >
        {children}
      </span>
    </span>
  );
}

/**
 * A field's or heading's name with its help beside it: the "i" sits right after the words, on
 * their line.
 */
export function WithTip({
  about,
  tip,
  children,
  className,
}: {
  about: string;
  /** The help; without any, only the name shows. */
  tip?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  if (!tip) return <>{children}</>;
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
      {children}
      <InfoTip about={about}>{tip}</InfoTip>
    </span>
  );
}
