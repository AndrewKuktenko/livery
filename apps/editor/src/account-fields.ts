import type { AccountField } from "@livery/contract";

/** The Account's fields as the editor reads them: its name, and the fields every email has. */
export interface AccountFields {
  account: string;
  fields: readonly AccountField[];
}

const NONE: AccountFields = { account: "", fields: [] };

/**
 * The Account fields of the email being shown: its page sets them as it renders (template-page,
 * common-email-page), so "Insert a field" offers them in the Account's own group, chips name them
 * and show their example, and "Add a field…" offers one instead of a twin.
 */
let current: AccountFields = NONE;

export function setAccountFields(fields: AccountFields | undefined): void {
  current = fields ?? NONE;
}

/** The Account's fields of the email being shown, and the Account's name. */
export function accountFields(): AccountFields {
  return current;
}

/** The Account's field read by `path` (`move_out_date`), if it's one. */
export function accountFieldAt(path: string): AccountField | undefined {
  return current.fields.find((field) => field.key === path);
}

/** "Elevated Living's fields": the group the Account's fields are listed in. */
export function accountFieldsTitle(account: string): string {
  return `${account}'s fields`;
}

/** A name as two names are compared: "Move-out date" and "move out date" are the same. */
function plain(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/** Whether two names are the same name, ignoring case, spaces and punctuation. */
export function sameName(one: string, other: string): boolean {
  return plain(one) === plain(other);
}

/**
 * The Account's field named like `name`, ignoring case, spaces and punctuation: what "Add a
 * field…" offers instead of making a second one by the same name. Among `fields`, else the open
 * email's Account's.
 */
export function accountFieldNamed(
  name: string,
  fields: readonly AccountField[] = current.fields,
): AccountField | undefined {
  const wanted = plain(name);
  if (!wanted) return undefined;
  return fields.find((field) => plain(field.name) === wanted);
}

/** The keys an email's new field can't take: the Account's fields' keys. */
export function accountFieldKeys(fields: AccountFields | undefined = current): string[] {
  return (fields?.fields ?? []).map((field) => field.key);
}

/**
 * An email's own fields and its Account's, as one list for people to fill in (Send): its own
 * first, then the Account's. An own field with an Account's key is the Account's (it's listed
 * once, as the Account's).
 */
export function ownAndAccountFields<T extends { key: string }>(
  own: readonly T[],
  fields: AccountFields | undefined,
): (T | AccountField)[] {
  const theirs = fields?.fields ?? [];
  const keys = new Set(theirs.map((field) => field.key));
  return [...own.filter((field) => !keys.has(field.key)), ...theirs];
}

/**
 * An email's names for its fields by key with its Account's fields' added, for the picker and the
 * chips (`setVariableNames`). The Account's name wins: its field is the one the email reads.
 */
export function withAccountFieldNames(
  own: ReadonlyMap<string, string>,
  fields: AccountFields | undefined,
): Map<string, string> {
  return new Map([...own, ...(fields?.fields ?? []).map((f) => [f.key, f.name] as const)]);
}

/** The variables an email's text can read, with its Account's fields' keys after its own. */
export function withAccountFieldKeys(
  variables: readonly string[],
  fields: AccountFields | undefined,
): string[] {
  const keys = (fields?.fields ?? []).map((field) => field.key);
  return [...variables, ...keys.filter((key) => !variables.includes(key))];
}

/**
 * The example the preview gives the Account's field read by `path`, if it's one. As the server
 * does (`withAccountFields`), an email that declares the key itself (one pushed from code with
 * the same type) keeps its own example: then this is undefined, and the email's sample answers.
 */
export function accountFieldSample(
  path: string,
  schema: Record<string, unknown>,
): string | undefined {
  const own = schema.properties;
  if (typeof own === "object" && own !== null && Object.hasOwn(own, path)) return undefined;
  return accountFieldAt(path)?.example;
}
