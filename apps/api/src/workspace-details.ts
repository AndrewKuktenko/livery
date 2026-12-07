import {
  DETAIL_FIELDS_MAX,
  detailKeyOf,
  detailValue,
  FIXED_DETAILS,
  type DetailField,
  type DetailType,
  type NewDetailField,
  type WorkspaceDetails,
} from "@livery/contract";
import { and, asc, eq } from "drizzle-orm";
import { withAccount, withWorkspace, type Database, type WorkspaceTx } from "./db/client.ts";
import { accountDetailFields, workspaceDetails, workspaces } from "./db/schema.ts";

/**
 * Workspace details (docs/adr/0056): the fixed fields and the ones the Workspace's Account adds,
 * with this Workspace's values. The name is the Workspace's own; the rest are `workspace_details`
 * rows. Read inside `withWorkspace()`, which shows the Workspace's Account's fields too.
 */
export async function readDetails(tx: WorkspaceTx, workspaceId: string): Promise<WorkspaceDetails> {
  const custom = await tx
    .select({
      key: accountDetailFields.key,
      label: accountDetailFields.label,
      type: accountDetailFields.type,
    })
    .from(accountDetailFields)
    .orderBy(asc(accountDetailFields.createdAt), asc(accountDetailFields.key));
  const fields: DetailField[] = [
    ...FIXED_DETAILS.map((field) => ({ ...field, custom: false })),
    ...custom.map((field) => ({ ...field, type: field.type as DetailType, custom: true })),
  ];
  const [workspace] = await tx
    .select({ name: workspaces.name })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  const rows = await tx
    .select({ field: workspaceDetails.field, value: workspaceDetails.value })
    .from(workspaceDetails)
    .where(eq(workspaceDetails.workspaceId, workspaceId));
  const stored = new Map(rows.map((row) => [row.field, row.value]));
  const values: Record<string, string> = {};
  for (const { key } of fields) {
    values[key] = key === "name" ? (workspace?.name ?? "") : (stored.get(key) ?? "");
  }
  return { fields, values };
}

/**
 * The filled-in details, by key: what a publish reads, and what the drafts list as
 * `details/{key}`. An empty one is left out, so a Workspace that fills none has only its name.
 */
export async function filledDetails(
  tx: WorkspaceTx,
  workspaceId: string,
): Promise<Record<string, string>> {
  const { values } = await readDetails(tx, workspaceId);
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== ""));
}

/** Why a change to the details was refused (400 `invalid_detail`). */
export class DetailError extends Error {
  readonly code = "invalid_detail";
}

/**
 * Sets the details `changes` names; an empty value clears one, and `name` renames the Workspace
 * (it can't be empty). Each value is checked against its field's type first, so a refused
 * change changes nothing. Throws `DetailError`.
 */
export async function writeDetails(
  db: Database,
  workspaceId: string,
  changes: Readonly<Record<string, string>>,
): Promise<WorkspaceDetails> {
  return withWorkspace(db, workspaceId, async (tx) => {
    const { fields } = await readDetails(tx, workspaceId);
    const byKey = new Map(fields.map((field) => [field.key, field]));
    const values = new Map<string, string>();
    for (const [key, raw] of Object.entries(changes)) {
      const field = byKey.get(key);
      if (!field) throw new DetailError(`This Workspace has no field "${key}"`);
      const checked = detailValue(field.type, raw);
      if ("problem" in checked) throw new DetailError(`${field.label} ${checked.problem}`);
      if (key === "name" && (checked.value === "" || checked.value.length > 100)) {
        throw new DetailError("Name needs 1 to 100 characters");
      }
      values.set(key, checked.value);
    }
    for (const [field, value] of values) {
      if (field === "name") {
        await tx.update(workspaces).set({ name: value }).where(eq(workspaces.id, workspaceId));
      } else if (value === "") {
        await tx
          .delete(workspaceDetails)
          .where(
            and(eq(workspaceDetails.workspaceId, workspaceId), eq(workspaceDetails.field, field)),
          );
      } else {
        await tx
          .insert(workspaceDetails)
          .values({ workspaceId, field, value })
          .onConflictDoUpdate({
            target: [workspaceDetails.workspaceId, workspaceDetails.field],
            set: { value, updatedAt: new Date() },
          });
      }
    }
    return readDetails(tx, workspaceId);
  });
}

/** Why a field couldn't be added: the Account has as many as it may (409). */
export class TooManyFieldsError extends Error {
  readonly code = "too_many_fields";
}

/**
 * Adds a field to every Workspace of the Account, keyed from its label (`Office hours` →
 * `officeHours`, numbered past the fixed fields' keys and the Account's own).
 */
export async function addDetailField(
  db: Database,
  accountId: string,
  field: NewDetailField,
): Promise<DetailField> {
  return withAccount(db, accountId, async (tx) => {
    const existing = await tx
      .select({ key: accountDetailFields.key })
      .from(accountDetailFields)
      .where(eq(accountDetailFields.accountId, accountId));
    if (existing.length >= DETAIL_FIELDS_MAX) {
      throw new TooManyFieldsError(
        `An Account has at most ${String(DETAIL_FIELDS_MAX)} fields of its own`,
      );
    }
    const taken = new Set([
      ...FIXED_DETAILS.map((fixed) => fixed.key),
      ...existing.map((row) => row.key),
    ]);
    const key = detailKeyOf(field.label, taken);
    await tx
      .insert(accountDetailFields)
      .values({ accountId, key, label: field.label, type: field.type });
    return { key, label: field.label, type: field.type, custom: true };
  });
}

/** The fields the Account added to every Workspace's details, oldest first. */
export async function listDetailFields(db: Database, accountId: string): Promise<DetailField[]> {
  return withAccount(db, accountId, async (tx) => {
    const rows = await tx
      .select({
        key: accountDetailFields.key,
        label: accountDetailFields.label,
        type: accountDetailFields.type,
      })
      .from(accountDetailFields)
      .where(eq(accountDetailFields.accountId, accountId))
      .orderBy(asc(accountDetailFields.createdAt), asc(accountDetailFields.key));
    return rows.map((row) => ({ ...row, type: row.type as DetailType, custom: true }));
  });
}

/** Removes one of the Account's fields; false when it has none by that key. */
export async function removeDetailField(
  db: Database,
  accountId: string,
  key: string,
): Promise<boolean> {
  return withAccount(db, accountId, async (tx) => {
    const removed = await tx
      .delete(accountDetailFields)
      .where(and(eq(accountDetailFields.accountId, accountId), eq(accountDetailFields.key, key)))
      .returning({ key: accountDetailFields.key });
    return removed.length > 0;
  });
}
