/**
 * Account fields: values an Account's app sends with every email (Move-out date), defined once on
 * the Account and offered in every email of every Workspace of it. Each has a key the app sends
 * it by, which never changes once it's made.
 *
 * What may change follows from where the field is used. A field is in use while any of these
 * reads its key or declares it as its own: an email in any Workspace (its drafts or its live
 * Version: its subject, preview text, Element text, conditions and repeats, and its schema), the
 * code around every email (the Layout and Shared Slots), a saved Starter or Saved section (the
 * Workspace's or the Account's), or a common email (its draft and its published revision). Its
 * type can't change and it can't be removed while in use. An older Version isn't scanned.
 *
 * And a key can't become an Account field's while an email has a field of its own by it: an
 * email made in the editor, a common email or a saved Starter whatever its type, an email pushed
 * from code only when it has the key as another type (the Account's field is then the one shown).
 */
import type { Draft, DraftTemplate } from "@livery/compile";
import {
  ACCOUNT_FIELD_KEY_MAX,
  accountFieldExampleProblem,
  accountFieldKeyProblem,
  canonicalJson,
  emailDetailsDefinition,
  emailDetailKey,
  emailDetailsOf,
  keptEmailProperties,
  languageName,
  type AccountField,
  type AccountFieldChange,
  type AccountFieldUse,
  type CommonContent,
  type EmailDetailType,
  type NewAccountField,
  type StarterContent,
  type WorkspaceAccountFields,
} from "@livery/contract";
import { slotVariables } from "@livery/render";
import { and, asc, eq, max } from "drizzle-orm";
import { withAccount, withWorkspace, type Database, type WorkspaceTx } from "./db/client.ts";
import {
  accountFields,
  accounts,
  accountSections,
  accountStarters,
  commonTemplates,
  savedSections,
  starters,
  templates,
  workspaces,
} from "./db/schema.ts";
import { readSource, readVersion, type Source } from "./versions.ts";

/** Why a field write was refused, with its status: 400, 404 or 409. */
export class AccountFieldError extends Error {
  readonly code: "invalid_key" | "invalid_sample" | "field_exists" | "not_found";

  constructor(code: AccountFieldError["code"], message: string) {
    super(message);
    this.code = code;
  }

  get status(): 400 | 404 | 409 {
    if (this.code === "not_found") return 404;
    return this.code === "field_exists" ? 409 : 400;
  }
}

/** A write refused because emails use the field, or have its key as their own (409). */
export class FieldInUseError extends Error {
  readonly code = "field_in_use" as const;
  readonly uses: AccountFieldUse[];

  constructor(message: string, uses: AccountFieldUse[]) {
    super(message);
    this.uses = uses;
  }
}

/** The Account's fields, in the order they were added. Reads in `withAccount()` or `withWorkspace()`. */
export async function readAccountFields(
  tx: WorkspaceTx,
  accountId: string,
): Promise<AccountField[]> {
  return tx
    .select({
      key: accountFields.key,
      name: accountFields.name,
      type: accountFields.type,
      example: accountFields.example,
    })
    .from(accountFields)
    .where(eq(accountFields.accountId, accountId))
    .orderBy(asc(accountFields.position), asc(accountFields.createdAt));
}

/** A Workspace's Account's name and fields, read in the Workspace's own transaction. */
export async function readWorkspaceAccountFields(
  tx: WorkspaceTx,
  workspaceId: string,
): Promise<WorkspaceAccountFields> {
  const [row] = await tx
    .select({ accountId: workspaces.accountId, account: accounts.name })
    .from(workspaces)
    .innerJoin(accounts, eq(accounts.id, workspaces.accountId))
    .where(eq(workspaces.id, workspaceId));
  if (!row) throw new Error(`No Workspace ${workspaceId}`);
  return { account: row.account, fields: await readAccountFields(tx, row.accountId) };
}

/** A Workspace's Account's name and fields: what its emails offer under the Account's name. */
export async function workspaceAccountFields(
  db: Database,
  workspaceId: string,
): Promise<WorkspaceAccountFields> {
  return withWorkspace(db, workspaceId, (tx) => readWorkspaceAccountFields(tx, workspaceId));
}

/**
 * `content` without the fields of its own that take an Account field's key: a Starter's
 * `{{ firstName }}` is supplied by the Account's field of that key, so the copy made from the
 * Starter doesn't declare it again, nor require it (an Account field is never `required`).
 */
export function withoutAccountKeys<T extends { schema: Record<string, unknown>; sample: object }>(
  content: T,
  fields: readonly AccountField[],
): T {
  const declared = isObject(content.schema.properties) ? content.schema.properties : {};
  if (!fields.some((field) => Object.hasOwn(declared, field.key))) return content;
  const keys = new Set(fields.map((field) => field.key));
  const keep = (entries: object) =>
    Object.fromEntries(Object.entries(entries).filter(([key]) => !keys.has(key)));
  const { required, ...schema } = content.schema;
  const stillRequired = Array.isArray(required)
    ? required.filter((key) => !(typeof key === "string" && keys.has(key)))
    : required;
  return {
    ...content,
    schema: {
      ...schema,
      properties: keep(declared),
      ...(stillRequired === undefined ||
      (Array.isArray(stillRequired) && stillRequired.length === 0)
        ? {}
        : { required: stillRequired }),
    },
    sample: keep(content.sample),
  };
}

/**
 * Why a write of an email's own fields is refused for an Account's key, or undefined. An email
 * made in the editor (or a common email) may not declare an Account key, but one that already did
 * before the field existed keeps its declaration as it is: only a write that adds or changes it
 * is refused (`existing` is the schema stored now). An email pushed from code may declare the key
 * as long as it has the Account field's type, since the field is then the one shown.
 */
export function accountFieldRefusal(
  accountName: string,
  fields: readonly AccountField[],
  schema: Record<string, unknown>,
  how: { source: "code" | "editor"; existing?: Record<string, unknown> | undefined },
): string | undefined {
  const declared = isObject(schema.properties) ? schema.properties : {};
  const before = how.existing && isObject(how.existing.properties) ? how.existing.properties : {};
  const types = new Map(emailDetailsOf(schema, {}).map((detail) => [detail.key, detail.type]));
  const notPlain = keptEmailProperties(schema, {}).properties;
  for (const field of fields) {
    if (!Object.hasOwn(declared, field.key)) continue;
    if (how.source === "editor") {
      const unchanged =
        Object.hasOwn(before, field.key) &&
        canonicalJson(before[field.key]) === canonicalJson(declared[field.key]);
      if (unchanged) continue;
      return `${accountName} already has a field called “${field.name}”: use that one`;
    }
    const type = Object.hasOwn(notPlain, field.key) ? undefined : types.get(field.key);
    if (type === field.type) continue;
    const node = declared[field.key];
    const container =
      isObject(node) && (node.type === "array" || node.type === "object" || "items" in node);
    const declaredAs =
      type !== undefined ? `a ${type}` : container ? "a list or an object" : "another type";
    return `${accountName}'s field “${field.name}” (${field.key}) is a ${field.type}, and this email declares ${field.key} as ${declaredAs}: declare it as a ${field.type}, or leave it out`;
  }
  return undefined;
}

/**
 * `draft` with every Account field offered in every email, as its own fields are: an optional
 * property of the schema (its name as the title, never `required`) and its example in the
 * sample. An email that declares the key itself keeps its own property and its own sample
 * value; for any other the Account's example replaces what the sample has, and a field with no
 * example (a text one, or one from before a number, date or link field needed one) takes a
 * stale value out. Versions aren't changed: Account fields aren't snapshotted, so a publish
 * checks with the Account's examples as they are then.
 */
export async function withAccountFields(
  tx: WorkspaceTx,
  workspaceId: string,
  draft: Draft,
): Promise<Draft> {
  const [row] = await tx
    .select({ accountId: workspaces.accountId })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  if (!row) return draft;
  const fields = await readAccountFields(tx, row.accountId);
  if (fields.length === 0) return draft;
  const { schema: added, sample: examples } = emailDetailsDefinition(fields);
  const addedProperties = added.properties as Record<string, unknown>;
  const withFields = (template: DraftTemplate): DraftTemplate => {
    // An email without a schema isn't checked for the variables it reads: it stays so.
    const schema = template.schema;
    if (!schema) return template;
    const own = isObject(schema.properties) ? schema.properties : {};
    const properties = { ...own };
    for (const [key, property] of Object.entries(addedProperties)) {
      if (!Object.hasOwn(own, key)) properties[key] = property;
    }
    // A sample value stays only for a key the email declares itself; any other is stale.
    const sample = { ...template.sample };
    for (const key of Object.keys(addedProperties)) {
      if (Object.hasOwn(own, key)) continue;
      if (Object.hasOwn(examples, key)) sample[key] = examples[key];
      else delete sample[key];
    }
    return { ...template, schema: { ...schema, properties }, sample };
  };
  return { ...draft, templates: draft.templates.map(withFields) };
}

/** Why a field's example can't be saved (`accountFieldExampleProblem`), as the error to throw. */
function exampleProblem(field: AccountField): AccountFieldError | undefined {
  const problem = accountFieldExampleProblem(field);
  return problem ? new AccountFieldError("invalid_sample", problem) : undefined;
}

const KEY_MAX = ACCOUNT_FIELD_KEY_MAX;

/**
 * A key from a field's name, as an email's field gets one (`emailDetailKey`: `Resident name` →
 * `residentName`, never one of Livery's own words), numbered past `taken` within the key rule:
 * the name's part is cut short to leave the number room.
 */
function keyFromName(name: string, taken: ReadonlySet<string>): string {
  const base = emailDetailKey(name, new Set());
  if (!taken.has(base) && !accountFieldKeyProblem(base)) return base;
  for (let n = 2; ; n += 1) {
    const number = String(n);
    const key = `${base.slice(0, KEY_MAX - number.length)}${number}`;
    if (!taken.has(key) && !accountFieldKeyProblem(key)) return key;
  }
}

/**
 * Adds a field, keyed as typed or from its name (`Resident name` → `residentName`, numbered past
 * the Account's own keys and those emails, common emails and saved Starters have as their own
 * fields' that would clash). Throws `AccountFieldError` (a bad key or example, a key the Account
 * has) or `FieldInUseError` (emails have the key as a field of their own).
 */
export async function addAccountField(
  db: Database,
  accountId: string,
  input: NewAccountField,
): Promise<AccountField> {
  if (input.key !== undefined) {
    const problem = accountFieldKeyProblem(input.key);
    if (problem) throw new AccountFieldError("invalid_key", problem);
  }
  const existing = await withAccount(db, accountId, (tx) => readAccountFields(tx, accountId));
  const taken = new Set(existing.map((field) => field.key));
  if (input.key !== undefined && taken.has(input.key)) {
    throw new AccountFieldError(
      "field_exists",
      `The account has a field with the key ${input.key}`,
    );
  }
  let field: AccountField = {
    key: input.key ?? keyFromName(input.name, taken),
    name: input.name,
    type: input.type,
    example: input.example,
  };
  const invalid = exampleProblem(field);
  if (invalid) throw invalid;

  // A typed key an email has as its own is refused; one made from the name is numbered past it.
  for (;;) {
    const clashes = await accountFieldClashes(db, accountId, field);
    if (clashes.length === 0) break;
    if (input.key !== undefined) {
      throw new FieldInUseError(
        `An email already has a field of its own with the key ${field.key}: ${describeUses(clashes)}. Type another key, or take that field out of it first.`,
        clashes,
      );
    }
    taken.add(field.key);
    field = { ...field, key: keyFromName(input.name, taken) };
  }

  return withAccount(db, accountId, async (tx) => {
    const [last] = await tx
      .select({ position: max(accountFields.position) })
      .from(accountFields)
      .where(eq(accountFields.accountId, accountId));
    const inserted = await tx
      .insert(accountFields)
      .values({ accountId, ...field, position: (last?.position ?? -1) + 1 })
      .onConflictDoNothing()
      .returning({ key: accountFields.key });
    if (inserted.length === 0) {
      throw new AccountFieldError(
        "field_exists",
        `The account has a field with the key ${field.key}`,
      );
    }
    return field;
  });
}

async function readField(db: Database, accountId: string, key: string): Promise<AccountField> {
  const fields = await withAccount(db, accountId, (tx) => readAccountFields(tx, accountId));
  const field = fields.find((each) => each.key === key);
  if (!field) throw new AccountFieldError("not_found", "The account has no field by that key");
  return field;
}

/**
 * Renames a field, or changes its example or type; its key stays. A type change is refused
 * (`FieldInUseError`) while anything uses the field, and a change of type or example must leave
 * an example of the field's type, which a number, date or link field must have
 * (`AccountFieldError`). A rename alone keeps the example as it is.
 */
export async function changeAccountField(
  db: Database,
  accountId: string,
  key: string,
  change: AccountFieldChange,
): Promise<AccountField> {
  const field = await readField(db, accountId, key);
  const changed: AccountField = {
    key,
    name: change.name ?? field.name,
    type: change.type ?? field.type,
    example: change.example ?? field.example,
  };
  if (changed.type !== field.type) {
    const uses = await accountFieldUses(db, accountId, key);
    if (uses.length > 0) {
      throw new FieldInUseError(
        `“${field.name}” can't change type while it's used: ${describeUses(uses)}. Take it out of them first.`,
        uses,
      );
    }
  }
  const invalid =
    change.type !== undefined || change.example !== undefined ? exampleProblem(changed) : undefined;
  if (invalid) throw invalid;
  await withAccount(db, accountId, (tx) =>
    tx
      .update(accountFields)
      .set({ name: changed.name, type: changed.type, example: changed.example })
      .where(and(eq(accountFields.accountId, accountId), eq(accountFields.key, key))),
  );
  return changed;
}

/** Removes a field nothing uses; refused (`FieldInUseError`) while anything does. */
export async function removeAccountField(
  db: Database,
  accountId: string,
  key: string,
): Promise<void> {
  const field = await readField(db, accountId, key);
  const uses = await accountFieldUses(db, accountId, key);
  if (uses.length > 0) {
    throw new FieldInUseError(
      `“${field.name}” can't be removed while it's used: ${describeUses(uses)}. Take it out of them first.`,
      uses,
    );
  }
  await withAccount(db, accountId, (tx) =>
    tx
      .delete(accountFields)
      .where(and(eq(accountFields.accountId, accountId), eq(accountFields.key, key))),
  );
}

// ---------------------------------------------------------------------------------------------
// Where a key is read or declared
// ---------------------------------------------------------------------------------------------

/** A place that reads the key, declares it, or both. */
interface Finding {
  /** Tells one place from another (a Workspace's ID, then the place in it). */
  id: string;
  use: AccountFieldUse;
  reads: boolean;
  /** The schema property it declares the key with; undefined when it doesn't. */
  declares: unknown;
  /** An email pushed from code, whose own field of the key is no clash while the type matches. */
  fromCode: boolean;
}

/**
 * Every place in the Account that reads `key` or declares it (see the top of this file): its
 * Workspaces, oldest first, each read in its own `withWorkspace()`, then the Account's own
 * Starters, sections and common emails. One use per place, its emails before its Starters,
 * sections and common emails, each by name.
 */
export async function accountFieldUses(
  db: Database,
  accountId: string,
  key: string,
): Promise<AccountFieldUse[]> {
  const found = await findings(db, accountId, key);
  return placesOf(found.filter((finding) => finding.reads || finding.declares !== undefined));
}

/**
 * The places whose own field has `field`'s key, so it can't become the Account's: one made in
 * the editor (an email, a common email, a saved Starter) whatever its type, one pushed from code
 * when its type isn't `field`'s.
 */
export async function accountFieldClashes(
  db: Database,
  accountId: string,
  field: Pick<AccountField, "key" | "type">,
): Promise<AccountFieldUse[]> {
  const found = await findings(db, accountId, field.key);
  return placesOf(
    found.filter(
      (finding) =>
        finding.declares !== undefined &&
        (!finding.fromCode || declaredType(field.key, finding.declares) !== field.type),
    ),
  );
}

/** One use per place, in order: by Workspace (the Account last), then what, then name. */
function placesOf(found: Finding[]): AccountFieldUse[] {
  const seen = new Map<string, AccountFieldUse>();
  for (const finding of found) if (!seen.has(finding.id)) seen.set(finding.id, finding.use);
  return [...seen.values()];
}

/** A declared property's type as a field's, or undefined for a list or an object. */
function declaredType(key: string, property: unknown): EmailDetailType | undefined {
  const schema = { type: "object", properties: { [key]: property } };
  if (Object.hasOwn(keptEmailProperties(schema, {}).properties, key)) return undefined;
  return emailDetailsOf(schema, {})[0]?.type;
}

const WHERE_ORDER: Record<AccountFieldUse["where"], number> = {
  email: 0,
  starter: 1,
  section: 2,
  common: 3,
};

async function findings(db: Database, accountId: string, key: string): Promise<Finding[]> {
  const { account, places } = await withAccount(db, accountId, async (tx) => {
    const [row] = await tx
      .select({ name: accounts.name })
      .from(accounts)
      .where(eq(accounts.id, accountId));
    const rows = await tx
      .select({ id: workspaces.id, name: workspaces.name })
      .from(workspaces)
      .where(eq(workspaces.accountId, accountId))
      .orderBy(asc(workspaces.createdAt), asc(workspaces.id));
    return { account: row?.name ?? "", places: rows };
  });
  const found: Finding[] = [];
  for (const place of places) {
    found.push(...(await withWorkspace(db, place.id, (tx) => workspaceFindings(tx, place, key))));
  }
  found.push(
    ...(await withAccount(db, accountId, (tx) => accountFindings(tx, accountId, account, key))),
  );
  return found;
}

/** A Workspace's or the Account's findings in order: emails, Starters, sections, then by name. */
function sorted(found: Finding[]): Finding[] {
  return found.toSorted(
    (a, b) =>
      WHERE_ORDER[a.use.where] - WHERE_ORDER[b.use.where] ||
      Number(a.use.email !== null) - Number(b.use.email !== null) ||
      (a.use.email ?? "").localeCompare(b.use.email ?? ""),
  );
}

async function workspaceFindings(
  tx: WorkspaceTx,
  place: { id: string; name: string },
  key: string,
): Promise<Finding[]> {
  const emails = await tx
    .select({ key: templates.key, name: templates.name, source: templates.source })
    .from(templates)
    .where(eq(templates.workspaceId, place.id));
  const byKey = new Map(emails.map((email) => [email.key, email]));
  const sectionRows = await tx
    .select({ id: savedSections.id, name: savedSections.name })
    .from(savedSections)
    .where(eq(savedSections.workspaceId, place.id));
  const sectionNames = new Map(sectionRows.map((row) => [row.id, row.name]));

  const found: Finding[] = [];
  const at = (
    id: string,
    use: Omit<AccountFieldUse, "workspace">,
    reads: boolean,
    declares?: unknown,
    fromCode = false,
  ) => {
    if (!reads && declares === undefined) return;
    found.push({
      id: `${place.id}\u0000${id}`,
      use: { workspace: place.name, ...use },
      reads,
      declares,
      fromCode,
    });
  };

  const live = (await readVersion(tx, place.id))?.source ?? {};
  for (const source of [await readSource(tx, place.id), live]) {
    for (const part of sourceParts(source, key)) {
      if (part.kind === "frame") {
        at("frame", { email: null, where: "email" }, part.reads);
      } else if (part.kind === "section") {
        const name = sectionNames.get(part.id) ?? null;
        at(`section\u0000${part.id}`, { email: name, where: "section" }, part.reads);
      } else {
        const email = byKey.get(part.template);
        at(
          `email\u0000${part.template}`,
          { email: email?.name ?? part.template, where: "email" },
          part.reads,
          part.declares,
          // An email gone from the drafts but still live counts as one made in the editor.
          email?.source === "code",
        );
      }
    }
  }

  const saved = await tx
    .select({ id: starters.id, name: starters.name, content: starters.content })
    .from(starters)
    .where(eq(starters.workspaceId, place.id));
  for (const starter of saved) {
    at(
      `starter\u0000${starter.id}`,
      { email: starter.name, where: "starter" },
      contentReads(starter.content, key),
      declaredIn(starter.content.schema, key),
    );
  }
  return sorted(found);
}

async function accountFindings(
  tx: WorkspaceTx,
  accountId: string,
  account: string,
  key: string,
): Promise<Finding[]> {
  const found: Finding[] = [];
  const at = (
    id: string,
    use: Omit<AccountFieldUse, "workspace">,
    reads: boolean,
    declares: unknown,
  ) => {
    if (!reads && declares === undefined) return;
    found.push({
      id: `account\u0000${id}`,
      use: { workspace: account, ...use },
      reads,
      declares,
      fromCode: false,
    });
  };

  const saved = await tx
    .select({
      id: accountStarters.id,
      name: accountStarters.name,
      content: accountStarters.content,
    })
    .from(accountStarters)
    .where(eq(accountStarters.accountId, accountId));
  for (const starter of saved) {
    at(
      `starter\u0000${starter.id}`,
      { email: starter.name, where: "starter" },
      contentReads(starter.content, key),
      declaredIn(starter.content.schema, key),
    );
  }

  const sections = await tx
    .select({
      id: accountSections.id,
      name: accountSections.name,
      content: accountSections.content,
    })
    .from(accountSections)
    .where(eq(accountSections.accountId, accountId));
  for (const section of sections) {
    at(
      `section\u0000${section.id}`,
      { email: section.name, where: "section" },
      valueReads(parsed(section.content), key),
      undefined,
    );
  }

  const commons = await tx
    .select({
      id: commonTemplates.id,
      name: commonTemplates.name,
      draft: commonTemplates.draft,
      published: commonTemplates.published,
    })
    .from(commonTemplates)
    .where(eq(commonTemplates.accountId, accountId));
  for (const common of commons) {
    for (const content of [common.draft, common.published]) {
      if (!content) continue;
      const english = contentReads(content, key);
      // Read by its other languages alone, they are named: its English doesn't show the field.
      const languages = english ? [] : languagesReading(content, key);
      at(
        `common\u0000${common.id}`,
        { email: common.name, where: "common", ...(languages.length > 0 && { languages }) },
        english || languages.length > 0,
        declaredIn(content.schema, key),
      );
    }
  }
  return sorted(found);
}

/** One part of a Workspace's Source that reads or declares the key. */
type SourcePart =
  | { kind: "frame"; reads: boolean }
  | { kind: "section"; id: string; reads: boolean }
  | { kind: "email"; template: string; reads: boolean; declares: unknown };

const TEMPLATE_PATH = /^templates\/([^/]+)(\/.*)?$/;
const SECTION_PATH = /^sections\/([^/]+)$/;

/**
 * The parts of a Source (drafts or a Version's, paths as `versions.ts` writes them) that read
 * `key` or declare it: the Layout and its Shared Slots (the frame of every email), each
 * Template's definition, Slots and Body design, and each Saved section. The Theme and the
 * Workspace fields are values, not Liquid, and read nothing.
 */
function sourceParts(source: Source, key: string): SourcePart[] {
  const parts: SourcePart[] = [];
  for (const [path, value] of Object.entries(source)) {
    if (path === "layout" || path.startsWith("layout/")) {
      parts.push({ kind: "frame", reads: liquidReads(value, key) });
      continue;
    }
    const section = SECTION_PATH.exec(path);
    if (section) {
      parts.push({ kind: "section", id: section[1]!, reads: valueReads(parsed(value), key) });
      continue;
    }
    const template = TEMPLATE_PATH.exec(path);
    if (!template) continue;
    const [, name, rest] = template;
    if (rest === undefined) {
      const definition = parsed(value) as { schema?: unknown } | undefined;
      parts.push({
        kind: "email",
        template: name!,
        reads: false,
        declares: declaredIn(definition?.schema, key),
      });
    } else {
      // A Slot is Liquid; a Body design is JSON holding Liquid, conditions and repeats.
      const reads = rest.startsWith("/slots/")
        ? liquidReads(value, key)
        : valueReads(parsed(value) ?? value, key);
      parts.push({ kind: "email", template: name!, reads, declares: undefined });
    }
  }
  return parts;
}

function parsed(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The property a schema declares `key` with at its top level, or undefined. */
function declaredIn(schema: unknown, key: string): unknown {
  if (!isObject(schema) || !isObject(schema.properties)) return undefined;
  return Object.hasOwn(schema.properties, key) ? (schema.properties[key] ?? {}) : undefined;
}

/** Whether a Starter's or common email's content reads `key`: its text, design and subject. */
function contentReads(
  content: Pick<StarterContent, "subject" | "preheader" | "design" | "texts">,
  key: string,
): boolean {
  const { subject, preheader, design, texts } = content;
  return valueReads({ subject, preheader, design, texts }, key);
}

/** The other languages of a common email whose text reads `key`, as locales in order. */
function languagesReading(content: Pick<CommonContent, "translations">, key: string): string[] {
  return Object.entries(content.translations ?? {})
    .filter(([, text]) => valueReads(text, key))
    .map(([locale]) => locale)
    .toSorted();
}

/**
 * Whether anything in a value reads `key`: each string as Liquid, and each `variable` a
 * conditional's condition or a repeat names (a variable path, `move_out_date` or `lease.end`).
 */
function valueReads(value: unknown, key: string): boolean {
  if (typeof value === "string") return liquidReads(value, key);
  if (Array.isArray(value)) return value.some((item) => valueReads(item, key));
  if (!isObject(value)) return false;
  return Object.entries(value).some(([name, inner]) =>
    name === "variable" && typeof inner === "string"
      ? inner.split(".")[0] === key
      : valueReads(inner, key),
  );
}

/**
 * Whether Liquid reads `key` as a top-level variable (`{{ key }}`, `{{ key | date }}`,
 * `{% if key %}`). Liquid that doesn't parse, which publish refuses, counts when the key is a
 * word inside its tags: better to keep a field a while longer than to break an email.
 */
function liquidReads(source: string, key: string): boolean {
  if (!source.includes(key)) return false;
  const paths = slotVariables(source);
  if (paths.some((path) => path[0] === key)) return true;
  if (paths.length > 0) return false;
  const word = key.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(\\{\\{|\\{%)[^}]*?(?<![A-Za-z0-9_.])${word}(?![A-Za-z0-9_])`).test(source);
}

// ---------------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------------

/** Each place in a person's words: Maple Court's email “Move-out reminder”. */
export function describeUse(use: AccountFieldUse): string {
  const { workspace, email, where } = use;
  if (where === "email") {
    return email === null
      ? `the code around every email in ${workspace}`
      : `${workspace}'s email “${email}”`;
  }
  const what = { starter: "template", section: "section", common: "common email" }[where];
  if (email === null) return `a ${what} of ${workspace}`;
  // "(French)": where to look, when the email's English doesn't use it.
  const languages = use.languages?.map(languageName).join(", ");
  return `${workspace}'s ${what} “${email}”${languages ? ` (${languages})` : ""}`;
}

const LISTED = 5;

/** The first few places, and how many more. */
function describeUses(list: AccountFieldUse[]): string {
  const named = list.slice(0, LISTED).map(describeUse);
  const more = list.length - named.length;
  return more > 0 ? `${named.join(", ")} and ${String(more)} more` : named.join(", ");
}
