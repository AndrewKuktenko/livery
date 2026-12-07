import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";

/**
 * The line of a text being edited that `range` (its cursor or selection) is on, as wide as the
 * text: what a panel opened from the text's tools keeps clear of. Undefined when `range` isn't
 * in a text being edited.
 */
function editedLine(range: Range | undefined): DOMRect | undefined {
  if (!range) return undefined;
  const start = range.startContainer;
  const node = start instanceof Element ? start : start.parentElement;
  const editable = node?.closest<HTMLElement>('[contenteditable="true"]');
  if (!node || !editable?.isConnected) return undefined;
  let box = range.getBoundingClientRect();
  if (box.height === 0) {
    // An empty line has no box of its own: its paragraph's.
    const child = start instanceof Element ? start.childNodes[range.startOffset] : undefined;
    box = (child instanceof Element ? child : node).getBoundingClientRect();
  }
  const frame = editable.getBoundingClientRect();
  return new DOMRect(frame.left, box.top, frame.width, box.height);
}

/**
 * A panel in the top layer (the native popover API), placed under the button that opens it: it
 * escapes every scrolling or sticky parent, closes on Escape and on a click outside, and gives
 * focus back to its button. `usePopover` wires one button to one panel.
 *
 * `clearOfText` (a text's own tools): the panel never covers the line being edited. Under its
 * button where that's clear of the line, else above the button, else under the line, else above
 * it.
 */
export function usePopover({
  align = "start",
  clearOfText = false,
  anchor,
}: {
  align?: "start" | "end";
  clearOfText?: boolean;
  /** What it's placed under instead of its button: a field's chip in a text, opened by a click. */
  anchor?: Element | null;
} = {}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  /** The text's cursor or selection as the panel opened (`clearOfText`). */
  const edited = useRef<Range | undefined>(undefined);

  const place = useCallback(() => {
    const button = anchor ?? trigger.current;
    const element = panel.current;
    if (!button || !element) return;
    const rect = button.getBoundingClientRect();
    // Measured from the window's corner, where it's as wide as its words want: beside the
    // window's edge it would be squeezed, then placed for a width it no longer has.
    element.style.left = "0px";
    element.style.top = "0px";
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const gap = 6;
    const margin = 8;
    let left = align === "end" ? rect.right - width : rect.left;
    left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
    const below = rect.bottom + gap;
    const fits = (at: number) => at >= margin && at + height <= window.innerHeight - margin;
    let top = fits(below) ? below : Math.max(margin, rect.top - gap - height);
    const line = clearOfText ? editedLine(edited.current) : undefined;
    if (line && left < line.right && left + width > line.left) {
      const clear = (at: number) => fits(at) && (at >= line.bottom || at + height <= line.top);
      top =
        [below, rect.top - gap - height, line.bottom + gap, line.top - gap - height].find(clear) ??
        top;
    }
    element.style.left = `${String(left)}px`;
    element.style.top = `${String(top)}px`;
    element.style.visibility = "";
  }, [align, clearOfText, anchor]);

  useEffect(() => {
    if (!open) return undefined;
    place();
    const onMove = () => place();
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    // What's in it may change while it's open (a menu that becomes a form): placed again, in
    // the next frame (moving it mustn't happen while the observer is reporting its size).
    let later = 0;
    const resized = new ResizeObserver(() => {
      cancelAnimationFrame(later);
      later = requestAnimationFrame(onMove);
    });
    if (panel.current) resized.observe(panel.current);
    return () => {
      cancelAnimationFrame(later);
      resized.disconnect();
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open, place]);

  const close = useCallback(() => {
    if (panel.current?.matches(":popover-open")) panel.current.hidePopover();
  }, []);

  return {
    open,
    close,
    triggerProps: {
      ref: trigger,
      popoverTarget: id,
      "aria-expanded": open,
      "aria-controls": id,
    },
    panelProps: {
      ref: panel,
      id,
      popover: "auto" as const,
      onBeforeToggle: (event: { newState: string }) => {
        if (!clearOfText || event.newState !== "open") return;
        const selection = document.getSelection();
        edited.current =
          selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : undefined;
        // Shown once it's placed (`place`), so it's never seen over the line first.
        if (panel.current) panel.current.style.visibility = "hidden";
      },
      onToggle: (event: { newState: string }) => {
        const opening = event.newState === "open";
        setOpen(opening);
        if (!opening && panel.current?.contains(document.activeElement)) trigger.current?.focus();
      },
    },
  };
}

/** The panel's look: a small raised sheet. */
export const POPOVER_PANEL =
  "fixed inset-auto m-0 min-w-56 max-w-[min(22rem,calc(100vw-1rem))] rounded-lg border bg-background p-1 text-sm text-foreground shadow-lg";

/**
 * Tab from one of the panel's items closes the panel (the focus goes back to its button), so the
 * focus is never left behind an open menu. Not while Tab still has somewhere to go in the panel
 * that isn't an item (a search box over the list, a button under it): it goes there.
 */
function closeOnTab(event: KeyboardEvent<HTMLElement>, selector: string) {
  const panel = event.currentTarget;
  const from = event.target;
  if (!(from instanceof HTMLElement) || !from.matches(selector)) return;
  const stops = [
    ...panel.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, [tabindex]"),
  ].filter(
    (stop) =>
      stop === from ||
      (!stop.matches(`${selector}, :disabled, [tabindex="-1"], [type="hidden"]`) &&
        stop.checkVisibility()),
  );
  const at = stops.indexOf(from);
  if (event.shiftKey ? at > 0 : at < stops.length - 1) return;
  if (!panel.matches(":popover-open")) return;
  event.preventDefault();
  panel.hidePopover();
}

/**
 * Moves focus between the panel's items with the arrow keys, Home and End; Tab from an item closes
 * the panel (`closeOnTab`).
 */
export function onMenuKeys(event: KeyboardEvent<HTMLElement>, selector = '[role^="menuitem"]') {
  if (event.key === "Tab") {
    closeOnTab(event, selector);
    return;
  }
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const items = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(`${selector}:not([disabled])`),
  ];
  if (items.length === 0) return;
  event.preventDefault();
  const index = items.indexOf(document.activeElement as HTMLElement);
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? items.length - 1
        : event.key === "ArrowDown"
          ? (index + 1) % items.length
          : (index - 1 + items.length) % items.length;
  items[next]?.focus();
}

/**
 * A button that opens a menu of actions. The menu's first item takes focus as it opens; choosing
 * an item closes it.
 */
export function Menu({
  label,
  trigger,
  triggerClassName,
  align = "end",
  children,
}: {
  /** The button's name, as a screen reader hears it. */
  label: string;
  trigger: ReactNode;
  triggerClassName?: string;
  align?: "start" | "end";
  children: (close: () => void) => ReactNode;
}) {
  const { open, close, triggerProps, panelProps } = usePopover({ align });
  useEffect(() => {
    if (!open) return;
    panelProps.ref.current
      ?.querySelector<HTMLElement>('[role^="menuitem"]:not([disabled])')
      ?.focus();
  }, [open]);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        {...triggerProps}
        className={cn(
          // Under a finger it's pressed from 44px, whatever its drawn size (as Button is).
          "relative inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md pointer-coarse:after:absolute pointer-coarse:after:-inset-2 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/70 aria-expanded:bg-muted aria-expanded:text-foreground",
          triggerClassName,
        )}
      >
        {trigger}
      </button>
      <div
        {...panelProps}
        role="menu"
        aria-label={label}
        onKeyDown={onMenuKeys}
        className={POPOVER_PANEL}
      >
        {open && children(close)}
      </div>
    </>
  );
}

// The keyboard's item is ringed inside its edge, so it's told from the one under the mouse. A
// greyed item fades its icon and name only: the line under them says why, and stays readable.
const ITEM =
  "flex w-full cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-1.5 text-left outline-none hover:bg-muted pointer-coarse:py-3 focus-visible:bg-muted focus-visible:shadow-[inset_0_0_0_2px_var(--ring)] disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:[&>span:first-child:not(:last-child)]:opacity-50 disabled:[&>span:last-child>:first-child]:opacity-50";

/** One action in a menu, with an optional line under it saying what it does. */
export function MenuItem({
  icon,
  children,
  hint,
  tone,
  disabled,
  onSelect,
}: {
  icon?: ReactNode;
  children: ReactNode;
  hint?: ReactNode;
  tone?: "destructive";
  disabled?: boolean;
  onSelect: () => void;
}) {
  // Named by its label alone; the line under it describes it.
  const id = useId();
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onSelect}
      aria-labelledby={`${id}-label`}
      aria-describedby={hint ? `${id}-hint` : undefined}
      className={cn(ITEM, tone === "destructive" && "text-destructive")}
    >
      {icon && <span className="mt-0.5 text-muted-foreground">{icon}</span>}
      <span className="flex min-w-0 flex-col">
        <span id={`${id}-label`}>{children}</span>
        {hint && (
          <span id={`${id}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </span>
        )}
      </span>
    </button>
  );
}

/** An on/off setting in a menu, drawn as a switch; choosing it flips it and keeps the menu open. */
export function MenuSwitch({
  checked,
  children,
  hint,
  disabled,
  onChange,
}: {
  checked: boolean;
  children: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  // Named by its label alone; the line under it describes it.
  const id = useId();
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      aria-labelledby={`${id}-label`}
      aria-describedby={hint ? `${id}-hint` : undefined}
      className={ITEM}
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative mt-0.5 inline-block h-4 w-7 shrink-0 rounded-full border transition-colors",
          checked ? "border-primary bg-primary" : "border-field bg-muted",
        )}
      >
        <span
          className={cn(
            // Off, the knob is a light grey on the dark track (the surface would vanish into it).
            "absolute top-px size-3 rounded-full shadow-sm transition-[left] forced-colors:bg-[ButtonText]",
            checked ? "left-[calc(100%-0.8125rem)] bg-background" : "left-px bg-foreground/60",
          )}
        />
      </span>
      <span className="flex min-w-0 flex-col">
        <span id={`${id}-label`}>{children}</span>
        {hint && (
          <span id={`${id}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </span>
        )}
      </span>
    </button>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="-mx-1 my-1 h-px bg-border" />;
}

/** Text at the top of a menu: what the thing it acts on is now. */
export function MenuNote({ children }: { children: ReactNode }) {
  return (
    <div className="px-2.5 pt-1.5 pb-2 text-xs leading-relaxed text-muted-foreground">
      {children}
    </div>
  );
}
