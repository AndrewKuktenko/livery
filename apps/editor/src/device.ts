import { createContext, createElement, useContext, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

/** Which device the email is shown for: the preview's width, and the designer's canvas. */
export type Device = "Desktop" | "Mobile";

/**
 * How the preview shows the email: on a device, or as a phone's inbox lists it, with the opened
 * email in dark mode. The designer's canvas has only the devices.
 */
export type PreviewView = Device | "Inbox";

type ViewState = [PreviewView, (view: PreviewView) => void];

const listeners = new Set<() => void>();
let current: PreviewView = "Desktop";

/**
 * The previews' view outside the designer (Brand, a Template's text): each opens on the
 * last one chosen while the page is open, Desktop after a reload.
 */
function usePageView(): ViewState {
  const device = useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => current,
  );
  return [
    device,
    (next) => {
      current = next;
      for (const listener of listeners) listener();
    },
  ];
}

/**
 * The designer's view, for the preview inside it: its Inbox (or, with no inbox, Preview), in
 * the canvas's place. `switchHidden` when the designer's own toolbar holds the switch.
 */
const ViewScope = createContext<{ state: ViewState; switchHidden: boolean } | undefined>(undefined);

/**
 * Gives the preview inside the designer the designer's view, so there's one Desktop / Mobile /
 * Inbox switch: the designer's toolbar's.
 */
export function SharedView({
  state,
  switchHidden = false,
  children,
}: {
  state: ViewState;
  /** The preview shows no switch of its own: the designer's toolbar has it. */
  switchHidden?: boolean;
  children: ReactNode;
}) {
  return createElement(ViewScope.Provider, { value: { state, switchHidden } }, children);
}

/** The preview's view: the designer's inside it, else the page's. */
export function usePreviewView(): ViewState {
  const scoped = useContext(ViewScope);
  const page = usePageView();
  return scoped?.state ?? page;
}

/** Whether the preview leaves its switch out, the designer's toolbar holding it. */
export function usePreviewSwitchHidden(): boolean {
  return useContext(ViewScope)?.switchHidden ?? false;
}

/** A window as narrow as a phone's (below Tailwind's `sm`, 640 px). */
function phoneWindow(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches;
}

/** The designer's view for the email last open in it: kept only for that email. */
let designerView: { email: string; view: PreviewView } | undefined;

/**
 * The designer's view: Desktop when an email opens (Mobile in a phone-sized window), Mobile or
 * Inbox kept while the same email stays open (a remount of the designer), never across emails
 * or reloads.
 */
export function useDesignerView(email: string): ViewState {
  const [view, setView] = useState<PreviewView>(() => {
    if (designerView?.email === email) return designerView.view;
    // Another email: it starts on Desktop, and so does the last one if it's opened again. On a
    // phone it's seen as a phone shows it, so two columns don't squeeze.
    designerView = undefined;
    return phoneWindow() ? "Mobile" : "Desktop";
  });
  return [
    view,
    (next) => {
      designerView = { email, view: next };
      setView(next);
    },
  ];
}
