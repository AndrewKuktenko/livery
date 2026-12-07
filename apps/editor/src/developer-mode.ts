import { useSyncExternalStore } from "react";

/**
 * "Show developer details": per person, off by default. Off, the editor leaves out what only
 * developers need (the Layout's code, Slot names and `{{ }}`, keys);
 * on, everything shows. Nothing is removed either way: a developer page reached by its address
 * still works, under a banner. Kept in this browser per person (by email), never in the URL.
 */
const KEY = "livery.developerDetails";
const listeners = new Set<() => void>();
let person: string | undefined;
let cached: { person: string | undefined; on: boolean } | undefined;

function storageKey(): string {
  return person ? `${KEY}:${person}` : KEY;
}

function read(): boolean {
  if (cached && cached.person === person) return cached.on;
  let on = false;
  try {
    on = localStorage.getItem(storageKey()) === "on";
  } catch {
    // Blocked storage: off, as for anyone new.
  }
  cached = { person, on };
  return on;
}

function notify() {
  for (const listener of listeners) listener();
}

/**
 * Who is signed in, so each person's choice is their own. The Workspace shell sets it as it
 * renders, before the pages under it read the choice: so nothing is told (it's mid-render).
 */
export function setDeveloperPerson(email: string | undefined) {
  if (email === person) return;
  person = email;
  cached = undefined;
}

export function setDeveloperDetails(on: boolean) {
  cached = { person, on };
  try {
    if (on) localStorage.setItem(storageKey(), "on");
    else localStorage.removeItem(storageKey());
  } catch {
    // Remembered until the page reloads.
  }
  notify();
}

/** Whether developer details show, kept up to date wherever it's switched. */
export function useDeveloperDetails(): boolean {
  return useSyncExternalStore((onChange) => {
    listeners.add(onChange);
    return () => listeners.delete(onChange);
  }, read);
}
