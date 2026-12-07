import { useSyncExternalStore } from "react";

/**
 * "Highlight fields": on by default, each field on the canvas is a tinted chip; off, it shows in
 * the email's own colours, as a recipient reads it. Kept in this browser, for every email.
 */
const KEY = "livery.fieldsPlain";
const listeners = new Set<() => void>();
let plain: boolean | undefined;

function read(): boolean {
  if (plain !== undefined) return !plain;
  plain = false;
  try {
    plain = localStorage.getItem(KEY) === "on";
  } catch {
    // Blocked storage: highlighted, as for anyone new.
  }
  return !plain;
}

export function setHighlightFields(on: boolean) {
  plain = !on;
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, "on");
  } catch {
    // Remembered until the page reloads.
  }
  for (const listener of listeners) listener();
}

/** Whether fields on the canvas are highlighted, kept up to date wherever it's switched. */
export function useHighlightFields(): boolean {
  return useSyncExternalStore((onChange) => {
    listeners.add(onChange);
    return () => listeners.delete(onChange);
  }, read);
}
