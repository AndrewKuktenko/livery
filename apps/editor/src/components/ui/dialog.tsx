import { useEffect, useId, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The dialog's main button: the filled one at its foot. */
const MAIN_BUTTON = '[data-dialog-footer] button[data-variant="default"]';
const CONTROLS = "a[href], button, input, select, textarea";

function usable(element: HTMLElement): boolean {
  return (
    !element.matches(':disabled, [tabindex="-1"], [data-info-tip], [type="hidden"]') &&
    element.getClientRects().length > 0
  );
}

/**
 * Where a dialog's focus starts, so Enter does something from the first moment: the element
 * marked `data-autofocus`, else its main button; while that one is greyed, the first control a
 * person can use, with `awaited` the greyed one to move to once it can be pressed. With nothing to
 * focus at all, the dialog itself. `settled` says the focus is where it's wanted: not while that
 * one is greyed, nor while there's none (it may not be drawn yet, as while a preview loads).
 */
function focusStart(dialog: HTMLDialogElement): {
  first: HTMLElement;
  awaited?: HTMLElement;
  settled: boolean;
} {
  const wanted =
    dialog.querySelector<HTMLElement>("[data-autofocus]") ??
    dialog.querySelector<HTMLElement>(MAIN_BUTTON);
  if (wanted && usable(wanted)) return { first: wanted, settled: true };
  const first = [...dialog.querySelectorAll<HTMLElement>(CONTROLS)].find(usable) ?? dialog;
  return { first, awaited: wanted ?? undefined, settled: false };
}

/**
 * A modal dialog on the native `<dialog>`: the page behind is inert, focus moves in (`focusStart`:
 * the element marked `data-autofocus` or the main button, and while that's greyed the first
 * control, until it can be pressed) and Escape closes it. Its heading names it and its description
 * describes it, as assistive technology reads them.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  className,
  closable = true,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
  /** False while it can't be left (a send under way): Escape and the backdrop do nothing. */
  closable?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return undefined;
    if (!open) {
      if (dialog.open) dialog.close();
      return undefined;
    }
    if (dialog.open) return undefined;
    dialog.showModal();
    // Never the browser's own pick: that would be the scrolling middle, ringed in blue.
    const start = focusStart(dialog);
    start.first.focus();
    if (start.settled) return undefined;
    // The main button is greyed (its checks still run, a name isn't typed yet) or not drawn yet
    // (what it acts on still loads): the focus goes to it once it can be pressed, unless the
    // person has moved it themselves meanwhile. A dialog that never has one keeps its focus.
    let placed = start.first;
    const watch = new MutationObserver(() => {
      const focus = document.activeElement;
      if (focus !== placed && focus !== dialog && focus !== document.body) {
        watch.disconnect();
        return;
      }
      const now = focusStart(dialog);
      if (!now.settled) {
        // What had the focus was greyed or taken away: the next control takes it.
        if (now.awaited && (!placed.isConnected || !usable(placed))) {
          placed = now.first;
          placed.focus();
        }
        return;
      }
      now.first.focus();
      watch.disconnect();
    });
    watch.observe(dialog, { subtree: true, childList: true, attributeFilter: ["disabled"] });
    // A key or a press in the dialog is the person's own doing (typing the name that ungreys
    // the button, say): the focus is theirs from then on.
    const theirs = () => watch.disconnect();
    dialog.addEventListener("keydown", theirs, { once: true });
    dialog.addEventListener("pointerdown", theirs, { once: true });
    return () => {
      watch.disconnect();
      dialog.removeEventListener("keydown", theirs);
      dialog.removeEventListener("pointerdown", theirs);
    };
  }, [open]);
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      // The label stands in while the heading isn't rendered (closed).
      aria-label={title}
      aria-labelledby={open ? `${id}-title` : undefined}
      aria-describedby={open && description ? `${id}-description` : undefined}
      onClose={() => {
        // Closed natively all the same (the browser's own way out): shown again until it may close.
        if (!closable && open) ref.current?.showModal();
        else onClose();
      }}
      onCancel={(event) => {
        if (!closable) event.preventDefault();
      }}
      // A click on the backdrop (the dialog element itself, outside its panel) closes it.
      onClick={(event) => {
        if (closable && event.target === ref.current) onClose();
      }}
      className={cn(
        "m-auto w-[min(40rem,calc(100vw-2rem))] max-w-none rounded-xl border bg-background p-0 text-foreground shadow-xl outline-none backdrop:bg-[var(--scrim)]",
        className,
      )}
    >
      {open && (
        <div className="flex max-h-[calc(100dvh-4rem)] flex-col">
          <div className="border-b px-5 pt-4 pb-3">
            <h2 id={`${id}-title`} className="text-base font-semibold tracking-tight">
              {title}
            </h2>
            {description && (
              <div id={`${id}-description`} className="mt-1 text-sm text-muted-foreground">
                {description}
              </div>
            )}
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

/**
 * The scrolling middle of a dialog. The keyboard can reach it to scroll (browsers make a scrolling
 * area focusable), and only then does it show a thin ring inside its edge, never around it all.
 */
export function DialogBody({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 outline-none focus-visible:shadow-[inset_0_0_0_2px_color-mix(in_oklab,var(--ring)_35%,transparent)]">
      {children}
    </div>
  );
}

/**
 * The dialog's buttons, at its foot. `note` says in a line what the main button does ("Publishes
 * Welcome only."), and `why` why it can't be pressed just now ("Fix 1 problem to publish"), right
 * beside it: a greyed button never goes unexplained.
 */
export function DialogFooter({
  children,
  note,
  why,
}: {
  children: ReactNode;
  note?: ReactNode;
  why?: string;
}) {
  // Footers that say nothing keep their buttons as they laid them out.
  if (!note && why === undefined) {
    return (
      <div
        data-dialog-footer
        className="flex flex-wrap items-center justify-end gap-2 border-t bg-canvas/60 px-5 py-3"
      >
        {children}
      </div>
    );
  }
  return (
    <div
      data-dialog-footer
      className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2.5 border-t bg-canvas/60 px-5 py-3"
    >
      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5 text-xs text-pretty">
        {why !== undefined && (
          <p role="note" className="font-medium text-foreground">
            {why}
          </p>
        )}
        {note && <p className="text-muted-foreground">{note}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}
