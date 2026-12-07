import { DEFAULT_LOCALE, localeChain } from "@livery/render";
import { own } from "./own.ts";

/** One Template's Slots (or the Shared Slots): Slot name → locale → Liquid source. */
export type SlotOverrides = Readonly<Record<string, Readonly<Record<string, string>>>>;

/**
 * Resolves every Slot of one Template for one recipient locale. Pure, so every locale can be
 * tested through publish.
 *
 * For each Slot, walk the locale chain (most specific first, ending at en-US) and take the first
 * locale it has a value in. Each Slot falls back on its own, so a subject written in `fr` and a
 * body written only in en-US give a French subject over an English body.
 */
export function resolveSlots(slots: SlotOverrides, locale: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(resolveSlotsWithLocale(slots, locale)).map(([slot, { value }]) => [slot, value]),
  );
}

/** A resolved Slot value, with the locale it came from. */
export interface SlotResolution {
  value: string;
  /** The locale in the chain whose value was used. */
  locale: string;
}

/** `resolveSlots`, also saying which locale each value came from. */
export function resolveSlotsWithLocale(
  slots: SlotOverrides,
  locale: string,
): Record<string, SlotResolution> {
  const chain = localeChain(locale);
  const resolved: Record<string, SlotResolution> = {};
  for (const slot of Object.keys(slots).toSorted()) {
    const byLocale = own(slots, slot);
    const found = chain.find((candidate) => own(byLocale, candidate) !== undefined);
    if (found !== undefined) resolved[slot] = { value: own(byLocale, found)!, locale: found };
  }
  return resolved;
}

/** The locales worth compiling: en-US first, then every locale a Slot has a value in. */
export function slotLocales(slots: SlotOverrides): string[] {
  const locales = new Set<string>();
  for (const byLocale of Object.values(slots)) {
    for (const locale of Object.keys(byLocale)) locales.add(locale);
  }
  locales.delete(DEFAULT_LOCALE);
  return [DEFAULT_LOCALE, ...[...locales].toSorted()];
}

/** Slots that have a value in some locale but none in en-US: a publish error. */
export function slotsMissingDefaultLocale(slots: SlotOverrides): string[] {
  const resolved = resolveSlots(slots, DEFAULT_LOCALE);
  return Object.keys(slots)
    .toSorted()
    .filter((slot) => !(slot in resolved));
}

/**
 * One Template's Slots with the Shared Slots it reads (docs/adr/0044). For each of `names` (the
 * Shared Slots the Layout reads) the Template's own Slot of that name wins if it has one;
 * otherwise the Shared Slot's values stand in. `shared` lists the names that came from the
 * Shared Slots.
 */
export function withSharedSlots(
  template: SlotOverrides,
  shared: SlotOverrides,
  names: readonly string[],
): { slots: SlotOverrides; shared: string[] } {
  const slots: Record<string, Readonly<Record<string, string>>> = { ...template };
  const used: string[] = [];
  for (const name of names) {
    const value = own(shared, name);
    if (value === undefined || own(template, name) !== undefined) continue;
    used.push(name);
    slots[name] = value;
  }
  return { slots, shared: used };
}
