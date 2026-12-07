import { useSyncExternalStore } from "react";

/**
 * Dark mode, off unless switched on: the dashboard is light by default (`data-mode="light"` in
 * index.html, index.css's `[data-mode="light"]`), and the You menu switches it to the dark look.
 * Kept in this browser, for whoever uses it, so the sign-in page opens in the same look;
 * index.html applies it before the page paints.
 */
const KEY = "livery.darkMode";
const listeners = new Set<() => void>();

function read(): boolean {
  return document.documentElement.dataset.mode !== "light";
}

export function setDarkMode(on: boolean): void {
  if (on) delete document.documentElement.dataset.mode;
  else document.documentElement.dataset.mode = "light";
  try {
    if (on) localStorage.setItem(KEY, "on");
    else localStorage.removeItem(KEY);
  } catch {
    // Blocked storage: kept until the page reloads.
  }
  for (const listener of listeners) listener();
}

/** Whether dark mode is on, kept up to date wherever it's switched. */
export function useDarkMode(): boolean {
  return useSyncExternalStore((onChange) => {
    listeners.add(onChange);
    return () => listeners.delete(onChange);
  }, read);
}
