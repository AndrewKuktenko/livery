import { DEFAULT_THEME } from "@livery/compile";
import { ACCOUNT_THEME_FIELDS, type AccountTheme, type AccountThemeField } from "@livery/contract";
import { and, eq } from "drizzle-orm";
import { withAccount, withWorkspace, type Database } from "./db/client.ts";
import { accountThemeFields, themeOverrides, workspaces } from "./db/schema.ts";

/**
 * An Account's Theme (docs/adr/0063): what each new Workspace of it starts with. A Workspace gets
 * a copy when it's created (`copyAccountTheme`), as its own drafts, so changing
 * the Account's afterwards never changes a Workspace that exists.
 */

/** Livery's default for each field of an Account's Theme that has one. */
const DEFAULTS = Object.fromEntries(
  ACCOUNT_THEME_FIELDS.flatMap((field) =>
    DEFAULT_THEME[field] === "" ? [] : [[field, DEFAULT_THEME[field]]],
  ),
);

/** The fields the Account's Theme sets, and Livery's default for those it may leave empty. */
export async function readAccountTheme(db: Database, accountId: string): Promise<AccountTheme> {
  const rows = await withAccount(db, accountId, (tx) =>
    tx
      .select({ field: accountThemeFields.field, value: accountThemeFields.value })
      .from(accountThemeFields)
      .where(eq(accountThemeFields.accountId, accountId)),
  );
  return {
    fields: Object.fromEntries(rows.map((row) => [row.field, row.value])),
    defaults: DEFAULTS,
  };
}

/** Sets one field of the Account's Theme. */
export async function setAccountThemeField(
  db: Database,
  accountId: string,
  field: AccountThemeField,
  value: string,
): Promise<void> {
  await withAccount(db, accountId, (tx) =>
    tx
      .insert(accountThemeFields)
      .values({ accountId, field, value })
      .onConflictDoUpdate({
        target: [accountThemeFields.accountId, accountThemeFields.field],
        set: { value, updatedAt: new Date() },
      }),
  );
}

/** Clears one field: new Workspaces start with Livery's default for it. */
export async function clearAccountThemeField(
  db: Database,
  accountId: string,
  field: AccountThemeField,
): Promise<void> {
  await withAccount(db, accountId, (tx) =>
    tx
      .delete(accountThemeFields)
      .where(and(eq(accountThemeFields.accountId, accountId), eq(accountThemeFields.field, field))),
  );
}

/**
 * Copies the Account's Theme into a new Workspace of it, as the Workspace's own drafts, and as the
 * Brand it starts with: what counts as live before its first publish, so nothing waits and its
 * first email goes out in the Account's Brand (docs/adr/0074).
 */
export async function copyAccountTheme(
  db: Database,
  accountId: string,
  workspaceId: string,
): Promise<void> {
  const { fields } = await readAccountTheme(db, accountId);
  const rows = Object.entries(fields).map(([field, value]) => ({ workspaceId, field, value }));
  if (rows.length === 0) return;
  await withWorkspace(db, workspaceId, async (tx) => {
    await tx.insert(themeOverrides).values(rows).onConflictDoNothing();
    await tx
      .update(workspaces)
      .set({ startingTheme: fields })
      .where(eq(workspaces.id, workspaceId));
  });
}
