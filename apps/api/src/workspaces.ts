import { randomUUID } from "node:crypto";
import {
  FREE_PLAN,
  type AccountRole,
  type HeardFrom,
  type HeardFromSource,
} from "@livery/contract";
import { DEFAULT_LAYOUT } from "@livery/compile";
import { and, eq, inArray, isNull, like, or, sql } from "drizzle-orm";
import { copyAccountTheme } from "./account-theme.ts";
import { isAccountRole } from "./auth/roles.ts";
import {
  enterWorkspace,
  withAccount,
  withWorkspace,
  type Database,
  type WorkspaceTx,
} from "./db/client.ts";
import {
  accountMembers,
  accounts,
  invitations,
  layouts,
  members,
  sendingDomains,
  testAddresses,
  workspaces,
} from "./db/schema.ts";
import type { SendingIdentities } from "./mail/ses-identities.ts";
import { checkWorkspaceRoom } from "./plans.ts";

/**
 * Accounts own Workspaces (docs/adr/0048). Livery writes both itself, in `withAccount()`: Better
 * Auth reads Workspaces (as organizations) and their members, but never creates them.
 */

/**
 * A name as a slug (docs/adr/0062): its letters and digits in lowercase words joined by hyphens,
 * accents dropped ("Café Lumière" → `cafe-lumiere`), at most 40 characters. A name with none
 * is `workspace`.
 */
export function slugOf(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return base || "workspace";
}

/** `slug`, or the first of `slug-2`, `slug-3`, … no other Workspace of the Account has. */
async function freeSlug(tx: WorkspaceTx, accountId: string, slug: string): Promise<string> {
  const taken = new Set(
    (
      await tx
        .select({ slug: workspaces.slug })
        .from(workspaces)
        .where(
          and(
            eq(workspaces.accountId, accountId),
            or(eq(workspaces.slug, slug), like(workspaces.slug, `${slug}-%`)),
          ),
        )
    ).map((row) => row.slug),
  );
  if (!taken.has(slug)) return slug;
  let n = 2;
  while (taken.has(`${slug}-${String(n)}`)) n++;
  return `${slug}-${String(n)}`;
}

/** Whether another Workspace of `accountId` than `workspaceId` has `slug`. */
export async function slugTaken(
  db: Database,
  accountId: string,
  workspaceId: string,
  slug: string,
): Promise<boolean> {
  const rows = await withAccount(db, accountId, (tx) =>
    tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(and(eq(workspaces.accountId, accountId), eq(workspaces.slug, slug))),
  );
  return rows.some((row) => row.id !== workspaceId);
}

/**
 * Gives a new Workspace its starting content: the default Layout. `createWorkspace` makes the
 * Workspace row; this adds what Livery needs inside it.
 */
export async function provisionWorkspace(db: Database, workspaceId: string): Promise<void> {
  await withWorkspace(db, workspaceId, (tx) =>
    tx.insert(layouts).values({ workspaceId, mjml: DEFAULT_LAYOUT }).onConflictDoNothing(),
  );
}

/** A slug asked for that another Workspace of the Account has (409 `slug_taken`). */
export class SlugTakenError extends Error {
  readonly code = "slug_taken";
  constructor(slug: string) {
    super(`Another workspace in this account is already "${slug}"`);
  }
}

/**
 * Removes a Workspace `createWorkspace` just made, with every row of it (each goes with its
 * Workspace): what's left when making it can't finish, such as an invitation that couldn't go.
 */
export async function removeWorkspace(
  db: Database,
  accountId: string,
  workspaceId: string,
): Promise<void> {
  await withAccount(db, accountId, (tx) =>
    tx
      .delete(workspaces)
      .where(and(eq(workspaces.id, workspaceId), eq(workspaces.accountId, accountId))),
  );
}

/**
 * A new Workspace in `accountId`, provisioned, starting with the Account's Theme (docs/adr/0063).
 * No one becomes its Member: the Account manages it. Its slug is `slug`, or made from the name.
 * Throws `WorkspaceLimitError` when the Account has as many as its plan allows (docs/adr/0054),
 * and `SlugTakenError` when another of its Workspaces has `slug`.
 */
export async function createWorkspace(
  db: Database,
  accountId: string,
  name: string,
  slug?: string,
): Promise<{ workspaceId: string; slug: string }> {
  const workspaceId = randomUUID();
  const made = await withAccount(db, accountId, async (tx) => {
    await checkWorkspaceRoom(tx, accountId);
    // checkWorkspaceRoom makes creates in one Account take turns, so two can't take one slug.
    if (slug !== undefined && (await freeSlug(tx, accountId, slug)) !== slug) {
      throw new SlugTakenError(slug);
    }
    const chosen = slug ?? (await freeSlug(tx, accountId, slugOf(name)));
    await tx.insert(workspaces).values({ id: workspaceId, accountId, name, slug: chosen });
    return chosen;
  });
  await provisionWorkspace(db, workspaceId);
  await copyAccountTheme(db, accountId, workspaceId);
  return { workspaceId, slug: made };
}

/**
 * What signing up makes: an Account named after the person, with them as its Owner, and a first
 * Workspace of the same name (none for someone who signed up to join another's, `firstWorkspace`
 * false). It's on `plan`: Free unless the dev API or the tests name another.
 */
export async function createAccount(
  db: Database,
  owner: { userId: string; name: string },
  plan: string = FREE_PLAN.name,
  { firstWorkspace = true }: { firstWorkspace?: boolean } = {},
): Promise<{ accountId: string; workspaceId: string | null }> {
  const accountId = randomUUID();
  await withAccount(db, accountId, async (tx) => {
    await tx.insert(accounts).values({ id: accountId, name: owner.name, plan });
    await tx.insert(accountMembers).values({ accountId, userId: owner.userId, role: "owner" });
  });
  if (!firstWorkspace) return { accountId, workspaceId: null };
  const { workspaceId } = await createWorkspace(db, accountId, owner.name);
  return { accountId, workspaceId };
}

/**
 * Deletes an Account (docs/adr/0075): its row, and with it every Workspace of it and everything
 * they hold (each row goes with its Account or Workspace): members, invitations, keys, drafts,
 * Versions, the Sent log and both audit logs. The Account's sending
 * domain and each Workspace's own leave SES first. People keep their sign-ins and their other
 * Accounts. Says which Workspaces it had: their stored files, and the Account's, are still to
 * remove (stored-files.ts), and no row names them any more.
 */
export async function deleteAccount(
  db: Database,
  accountId: string,
  identities: SendingIdentities | undefined,
): Promise<{ workspaceIds: string[] }> {
  const own = await withAccount(db, accountId, (tx) =>
    tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.accountId, accountId)),
  );
  if (identities) {
    const domains = await withAccount(db, accountId, (tx) =>
      tx
        .select({ domain: sendingDomains.domain, status: sendingDomains.status })
        .from(sendingDomains)
        .where(and(eq(sendingDomains.accountId, accountId), isNull(sendingDomains.workspaceId))),
    );
    for (const { id } of own) {
      domains.push(
        ...(await withWorkspace(db, id, (tx) =>
          tx
            .select({ domain: sendingDomains.domain, status: sendingDomains.status })
            .from(sendingDomains)
            .where(eq(sendingDomains.workspaceId, id)),
        )),
      );
    }
    // A failed domain has no identity left (builtin-sending.ts).
    for (const domain of domains) {
      if (domain.status !== "failed") await identities.remove(domain.domain);
    }
  }
  await withAccount(db, accountId, (tx) => tx.delete(accounts).where(eq(accounts.id, accountId)));
  return { workspaceIds: own.map(({ id }) => id) };
}

/** Renames an Account: its Owners' choice, shown in its area and every invitation from it. */
export async function renameAccount(db: Database, accountId: string, name: string): Promise<void> {
  await withAccount(db, accountId, (tx) =>
    tx.update(accounts).set({ name }).where(eq(accounts.id, accountId)),
  );
}

/** How the Account's Owners heard of Livery: nulls until one answers or skips. */
export async function readHeardFrom(db: Database, accountId: string): Promise<HeardFrom> {
  const [row] = await withAccount(db, accountId, (tx) =>
    tx
      .select({ source: accounts.heardFrom, detail: accounts.heardFromDetail })
      .from(accounts)
      .where(eq(accounts.id, accountId)),
  );
  return { source: row?.source ?? null, detail: row?.detail ?? null };
}

/** Keeps an Owner's answer, replacing any earlier one; an empty detail is none. */
export async function writeHeardFrom(
  db: Database,
  accountId: string,
  source: HeardFromSource,
  detail: string | undefined,
): Promise<HeardFrom> {
  const kept = detail ? detail : null;
  await withAccount(db, accountId, (tx) =>
    tx
      .update(accounts)
      .set({ heardFrom: source, heardFromDetail: kept })
      .where(eq(accounts.id, accountId)),
  );
  return { source, detail: kept };
}

/** The person's role in the Account, if they have one. */
export async function accountRoleOf(
  db: Database,
  accountId: string,
  userId: string,
): Promise<{ accountMemberId: string; role: AccountRole } | undefined> {
  const [row] = await withAccount(db, accountId, (tx) =>
    tx
      .select({ id: accountMembers.id, role: accountMembers.role })
      .from(accountMembers)
      .where(and(eq(accountMembers.accountId, accountId), eq(accountMembers.userId, userId))),
  );
  return row && isAccountRole(row.role) ? { accountMemberId: row.id, role: row.role } : undefined;
}

/**
 * Gives `userId` the Account role `role`, or takes theirs away (`null`). The caller has checked
 * who may; this refuses to take the last Owner's role away.
 */
export async function setAccountRole(
  db: Database,
  accountId: string,
  userId: string,
  role: AccountRole | null,
): Promise<"done" | "last_owner"> {
  return withAccount(db, accountId, async (tx) => {
    // Role changes in an Account take turns, so two Owners taking each other's role away at
    // once can't leave it with none.
    await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .for("update");
    const owners = await tx
      .select({ userId: accountMembers.userId })
      .from(accountMembers)
      .where(and(eq(accountMembers.accountId, accountId), eq(accountMembers.role, "owner")));
    if (role !== "owner" && owners.length === 1 && owners[0]!.userId === userId) {
      return "last_owner";
    }
    const own = and(eq(accountMembers.accountId, accountId), eq(accountMembers.userId, userId));
    if (role === null) {
      await tx.delete(accountMembers).where(own);
      return "done";
    }
    await tx
      .insert(accountMembers)
      .values({ accountId, userId, role })
      .onConflictDoUpdate({
        target: [accountMembers.accountId, accountMembers.userId],
        set: { role },
      });
    return "done";
  });
}

/**
 * Takes a person out of an Account altogether, in one transaction (docs/adr/0087): their Account
 * role, their membership of every Workspace of it with the test addresses they confirmed there,
 * and every invitation still waiting that they sent or that was sent to them, so nothing of
 * theirs lets anyone in afterwards. The caller has checked who may; the last Owner is refused
 * and nothing changes.
 */
export async function removeAccountPerson(
  db: Database,
  accountId: string,
  person: { userId: string; email: string },
): Promise<"done" | "last_owner"> {
  return withAccount(db, accountId, async (tx) => {
    // Role changes in an Account take turns (see setAccountRole).
    await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .for("update");
    const roles = await tx
      .select({ id: accountMembers.id, userId: accountMembers.userId, role: accountMembers.role })
      .from(accountMembers)
      .where(eq(accountMembers.accountId, accountId));
    const owners = roles.filter((row) => row.role === "owner");
    if (owners.length === 1 && owners[0]!.userId === person.userId) return "last_owner";
    const own = roles.filter((row) => row.userId === person.userId).map((row) => row.id);
    await tx
      .delete(accountMembers)
      .where(
        and(eq(accountMembers.accountId, accountId), eq(accountMembers.userId, person.userId)),
      );
    const theirs = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.accountId, accountId));
    for (const { id: workspaceId } of theirs) {
      await enterWorkspace(tx, workspaceId);
      const left = await tx
        .delete(members)
        .where(and(eq(members.workspaceId, workspaceId), eq(members.userId, person.userId)))
        .returning({ id: members.id });
      // Test addresses are kept by membership, a Workspace's or the Account's.
      const memberIds = [...own, ...left.map((row) => row.id)];
      if (memberIds.length) {
        await tx
          .delete(testAddresses)
          .where(
            and(
              eq(testAddresses.workspaceId, workspaceId),
              inArray(testAddresses.memberId, memberIds),
            ),
          );
      }
      await tx
        .update(invitations)
        .set({ status: "canceled" })
        .where(
          and(
            eq(invitations.workspaceId, workspaceId),
            eq(invitations.status, "pending"),
            or(
              eq(invitations.inviterId, person.userId),
              eq(sql`lower(${invitations.email})`, person.email.toLowerCase()),
            ),
          ),
        );
    }
    return "done";
  });
}
