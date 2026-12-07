/**
 * Property names every JavaScript object already has (`constructor`, `toString`, `__proto__`,
 * ...). Template keys, Slot names and external IDs become object keys in the API, compile and the
 * bundle, so a name from this list could read or write a shared prototype instead of the
 * Workspace's own data. The contract refuses them.
 */
export const RESERVED_NAMES: ReadonlySet<string> = new Set(
  Object.getOwnPropertyNames(Object.prototype),
);

export function isReservedName(name: string): boolean {
  return RESERVED_NAMES.has(name);
}

export const RESERVED_NAME_MESSAGE = "This name is reserved; choose another";
