import { templateKeyInWords, type Template } from "@livery/contract";

/** What people call an email: its own name, else its key in words. */
export function emailName(template: Pick<Template, "key" | "name">): string {
  return template.name ?? templateTitle(template.key);
}

/** Each email's own name, by its key, as the open Workspace's emails last loaded. */
let names: ReadonlyMap<string, string> = new Map();

/** Remembers the open Workspace's emails' names (set as its email list loads). */
export function setEmailNames(emails: readonly { key: string; name?: string | null }[]): void {
  names = new Map(emails.flatMap(({ key, name }) => (name ? [[key, name] as const] : [])));
}

/**
 * What people call an email they know only by its key (a change list's path): its own name, as
 * the email list has it, else its key in words.
 */
export function emailTitle(key: string): string {
  return names.get(key) ?? templateTitle(key);
}

/** A Template's key as a title: `booking.confirmed` → "Booking confirmed" (as the API says it). */
export const templateTitle = templateKeyInWords;
