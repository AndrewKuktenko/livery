/**
 * Plans (docs/adr/0054): an Account's plan names its monthly allowance of built-in sends, its
 * daily cap and how many Workspaces it may have. There's no billing: the operator's plan script
 * (`src/set-plan.ts`, which runs `runPlanScript`) defines plans and puts Accounts on them. The
 * migrations define Free, which every Account starts on.
 *
 * Built-in sends count per Account per UTC month, as `sending_events` rows of kind `sent`
 * (builtin-sending.ts reserves one per send). Provider and App sending, test keys and test sends
 * never make one, so they don't count.
 *
 * A plan's emails and editors (docs/adr/0116) are checked only when one more would be made: an
 * Account already past either keeps what it has, and edits and publishes it as before.
 */
import { parseArgs } from "node:util";
import {
  ALLOWANCE_NOTICE_SHARE,
  isUuid,
  type AccountPerson,
  type AccountPlan,
  type PlanDefinition,
  type PlanNotice,
  type PlanSettings,
  type Role,
  SUPPORT_EMAIL,
} from "@livery/contract";
import { and, count, eq, gte, isNull, sql } from "drizzle-orm";
import { roleCan } from "./auth/roles.ts";
import {
  asOperator,
  enterWorkspace,
  withAccount,
  type Database,
  type WorkspaceTx,
} from "./db/client.ts";
import {
  accounts,
  commonTemplates,
  plans,
  sendingEvents,
  templates,
  workspaces,
} from "./db/schema.ts";

/**
 * The plan the dev API and the tests put new Accounts on, so the reference app and the test
 * harness can make more Workspaces than Free allows, and as many emails and editors as they
 * like. Production never defines it.
 */
export const DEVELOPMENT_PLAN: PlanSettings = {
  name: "development",
  monthlyAllowance: 100_000,
  dailyCap: 10_000,
  workspaces: 100,
  templates: null,
  editors: null,
};

const PLAN_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** "1 email", "5 emails". */
const counted = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`;

/** Thrown when an Account already has as many Workspaces as its plan allows. */
export class WorkspaceLimitError extends Error {
  readonly code = "workspace_limit_reached";
}

/** Thrown when an Account already has as many emails as its plan allows (docs/adr/0116). */
export class TemplateLimitError extends Error {
  readonly code = "template_limit_reached";
}

/** Thrown when an Account already has as many editors as its plan allows (docs/adr/0116). */
export class EditorLimitError extends Error {
  readonly code = "editor_limit_reached";
}

/** The first moment of `now`'s UTC month, and of the next one. */
export function monthOf(now: Date): { start: Date; next: Date } {
  return {
    start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    next: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
  };
}

/** Midnight UTC on `now`'s day. */
export function dayOf(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** How many sends 80% of `allowance` is: the first send at or past it brings the notice. */
export function noticeThreshold(allowance: number): number {
  return Math.ceil(allowance * ALLOWANCE_NOTICE_SHARE);
}

/** The Account's plan, and when its Owners last heard they were near its allowance. */
export async function planOf(
  tx: WorkspaceTx,
  accountId: string,
): Promise<PlanSettings & { accountName: string; allowanceNoticeAt: Date | null }> {
  const [row] = await tx
    .select({
      name: plans.name,
      monthlyAllowance: plans.monthlyAllowance,
      dailyCap: plans.dailyCap,
      workspaces: plans.workspaces,
      templates: plans.templates,
      editors: plans.editors,
      accountName: accounts.name,
      allowanceNoticeAt: accounts.allowanceNoticeAt,
    })
    .from(accounts)
    .innerJoin(plans, eq(plans.name, accounts.plan))
    .where(eq(accounts.id, accountId));
  if (!row) throw new Error(`No Account ${accountId}`);
  return row;
}

/**
 * The Account's built-in sends this UTC month, today, and today from Livery's own address (what
 * the daily cap until a domain is verified counts, docs/adr/0059).
 */
export async function sendsCounted(
  tx: WorkspaceTx,
  accountId: string,
  now: Date,
): Promise<{ month: number; today: number; todayFromLivery: number }> {
  const day = dayOf(now).toISOString();
  const [row] = await tx
    .select({
      month: count(),
      today:
        sql<number>`count(*) filter (where ${sendingEvents.createdAt} >= ${day}::timestamptz)`.mapWith(
          Number,
        ),
      todayFromLivery:
        sql<number>`count(*) filter (where ${sendingEvents.createdAt} >= ${day}::timestamptz and not ${sendingEvents.ownDomain})`.mapWith(
          Number,
        ),
    })
    .from(sendingEvents)
    .where(
      and(
        eq(sendingEvents.accountId, accountId),
        eq(sendingEvents.kind, "sent"),
        gte(sendingEvents.createdAt, monthOf(now).start),
      ),
    );
  return {
    month: row?.month ?? 0,
    today: row?.today ?? 0,
    todayFromLivery: row?.todayFromLivery ?? 0,
  };
}

/**
 * Refuses a new Workspace in an Account that has as many as its plan allows. Call it in the
 * `withAccount()` transaction that inserts the Workspace: it takes a lock per Account, so two
 * creations can't both take the last place.
 */
export async function checkWorkspaceRoom(tx: WorkspaceTx, accountId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`workspaces:${accountId}`}))`);
  const plan = await planOf(tx, accountId);
  const [row] = await tx
    .select({ total: count() })
    .from(workspaces)
    .where(eq(workspaces.accountId, accountId));
  const total = row?.total ?? 0;
  if (total >= plan.workspaces) {
    throw new WorkspaceLimitError(
      `This account's plan includes ${String(plan.workspaces)} ${plan.workspaces === 1 ? "workspace" : "workspaces"}, and it has ${String(total)}. ${MORE}`,
    );
  }
}

/**
 * How many emails the Account has against its plan (docs/adr/0116): each common email once, and
 * each Workspace's own emails, pushed or made in the editor. A Workspace's copy of a common email
 * isn't counted: the common email is. Deleted ones are gone, so they aren't either.
 *
 * Templates are a Workspace's rows, so this enters each Workspace of the Account in turn, and
 * leaves `tx` in `workspaceId` (the Workspace the caller's transaction is in), or in none.
 */
export async function templatesCounted(
  tx: WorkspaceTx,
  accountId: string,
  workspaceId: string | null,
): Promise<number> {
  const [common] = await tx
    .select({ total: count() })
    .from(commonTemplates)
    .where(eq(commonTemplates.accountId, accountId));
  let total = common?.total ?? 0;
  const theirs = await tx
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(eq(workspaces.accountId, accountId));
  for (const { id } of theirs) {
    await enterWorkspace(tx, id);
    const [own] = await tx
      .select({ total: count() })
      .from(templates)
      .where(and(eq(templates.workspaceId, id), isNull(templates.commonTemplateId)));
    total += own?.total ?? 0;
  }
  await enterWorkspace(tx, workspaceId ?? "");
  return total;
}

/** What every limit's refusal ends with, now that Livery is free (docs/adr/0124). */
const MORE = `Need more? Write to ${SUPPORT_EMAIL}, or self-host Livery with no limits.`;

/**
 * Refuses one more email where the plan's `templates` is reached (docs/adr/0124): a Workspace's
 * own emails count in that Workspace (`workspaceId`, which `tx` is in), and the Account's common
 * emails count among themselves (`workspaceId` null). A Workspace's copy of a common email never
 * counts, and its publish is never refused. Call it in the transaction that inserts: it takes a
 * lock per Workspace (or Account), so two can't both take the last place.
 */
export async function checkTemplateRoom(
  tx: WorkspaceTx,
  accountId: string,
  workspaceId: string | null,
): Promise<void> {
  const plan = await planOf(tx, accountId);
  if (plan.templates === null) return;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`templates:${workspaceId ?? accountId}`}))`,
  );
  const [row] =
    workspaceId === null
      ? await tx
          .select({ total: count() })
          .from(commonTemplates)
          .where(eq(commonTemplates.accountId, accountId))
      : await tx
          .select({ total: count() })
          .from(templates)
          .where(and(eq(templates.workspaceId, workspaceId), isNull(templates.commonTemplateId)));
  const total = row?.total ?? 0;
  if (total >= plan.templates) {
    const what =
      workspaceId === null
        ? `${counted(plan.templates, "common email", "common emails")}, and this account has`
        : `${counted(plan.templates, "email", "emails")} in each workspace, and this one has`;
    throw new TemplateLimitError(`This plan includes up to ${what} ${String(total)}. ${MORE}`);
  }
}

/** Where the Account's people and invitations are read from: Better Auth's adapter (`Auth`). */
export interface AccountPeople {
  listAccountPeople(accountId: string): Promise<AccountPerson[]>;
  listAccountInvitations(
    accountId: string,
  ): Promise<{ email: string; role: Role; accountRole?: "admin" }[]>;
}

/** Whether a Workspace role, or an Account role, lets its holder edit emails. */
export function editsWith(role: Role, accountRole?: string | null): boolean {
  return Boolean(accountRole) || roleCan(role, "draft");
}

/**
 * Who counts against the plan's editors (docs/adr/0116), by email: the Account's Owners and
 * Admins, every Workspace's Managers and Editors, and whoever an invitation waiting (pending and
 * unexpired) would make one. Someone counts once, however many Workspaces they edit in.
 */
export async function editorsCounted(
  people: AccountPeople,
  accountId: string,
): Promise<{ emails: Set<string>; everyone: AccountPerson[] }> {
  const everyone = await people.listAccountPeople(accountId);
  const emails = new Set<string>();
  for (const person of everyone) {
    if (person.accountRole || person.workspaces.some((w) => editsWith(w.role))) {
      emails.add(person.email.toLowerCase());
    }
  }
  for (const invitation of await people.listAccountInvitations(accountId)) {
    if (editsWith(invitation.role, invitation.accountRole)) {
      emails.add(invitation.email.toLowerCase());
    }
  }
  return { emails, everyone };
}

/**
 * Refuses making someone an editor (inviting them as one, or giving them a role that edits) in
 * an Account that has as many as its plan allows, unless they count already. `newcomer` is who:
 * by email (an invitation), Account person, or Workspace membership.
 */
export async function checkEditorRoom(
  db: Database,
  people: AccountPeople,
  accountId: string,
  newcomer: { email: string } | { userId: string } | { memberId: string },
): Promise<void> {
  const plan = await withAccount(db, accountId, (tx) => planOf(tx, accountId));
  if (plan.editors === null) return;
  const { emails, everyone } = await editorsCounted(people, accountId);
  const email =
    "email" in newcomer
      ? newcomer.email
      : everyone.find((person) =>
          "userId" in newcomer
            ? person.userId === newcomer.userId
            : person.workspaces.some((w) => w.memberId === newcomer.memberId),
        )?.email;
  // No such person: the caller answers that, not the plan.
  if (email === undefined || emails.has(email.toLowerCase())) return;
  if (emails.size >= plan.editors) {
    throw new EditorLimitError(
      `This account's plan includes ${counted(plan.editors, "editor", "editors")}, and it has ${String(emails.size)}. Owners, admins, managers and editors count, and invitations to be one; viewers don't. ${MORE}`,
    );
  }
}

/** The Plan page's numbers: the plan, this month's and today's built-in sends, and the notice. */
export async function accountPlan(
  db: Database,
  people: AccountPeople,
  accountId: string,
  now: Date,
): Promise<AccountPlan> {
  const editors = (await editorsCounted(people, accountId)).emails.size;
  return withAccount(db, accountId, async (tx) => {
    const plan = await planOf(tx, accountId);
    const sent = await sendsCounted(tx, accountId, now);
    const [owned] = await tx
      .select({ total: count() })
      .from(workspaces)
      .where(eq(workspaces.accountId, accountId));
    const emails = await templatesCounted(tx, accountId, null);
    const { start, next } = monthOf(now);
    const notice: PlanNotice | null =
      sent.month >= plan.monthlyAllowance
        ? "allowance_reached"
        : sent.month >= noticeThreshold(plan.monthlyAllowance)
          ? "near_allowance"
          : null;
    return {
      plan: {
        name: plan.name,
        monthlyAllowance: plan.monthlyAllowance,
        dailyCap: plan.dailyCap,
        workspaces: plan.workspaces,
        templates: plan.templates,
        editors: plan.editors,
      },
      thisMonth: { sent: sent.month, startedAt: start.toISOString(), resetsAt: next.toISOString() },
      today: { sent: sent.today },
      workspaces: owned?.total ?? 0,
      templates: emails,
      editors,
      notice,
    };
  });
}

/**
 * Defines a plan, or changes one: every Account on it gets the new numbers at once. The
 * operator's plan script, the dev API and the tests call it; no route does. No `templates` or
 * `editors` is no limit on them: defining a plan again without one takes its limit away.
 */
export async function definePlan(db: Database, plan: PlanDefinition): Promise<PlanSettings> {
  if (!PLAN_NAME.test(plan.name)) {
    throw new Error(
      `A plan's name is lowercase letters, digits and dashes, at most 40: not "${plan.name}"`,
    );
  }
  const settings = {
    monthlyAllowance: plan.monthlyAllowance,
    dailyCap: plan.dailyCap,
    workspaces: plan.workspaces,
    templates: plan.templates ?? null,
    editors: plan.editors ?? null,
  };
  for (const [field, value] of [
    ["--monthly", settings.monthlyAllowance],
    ["--daily", settings.dailyCap],
    ["--workspaces", settings.workspaces],
    ["--templates", settings.templates ?? 1],
    ["--editors", settings.editors ?? 1],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new Error(`${field} takes a whole number of at least 1, not ${String(value)}`);
    }
  }
  await asOperator(db, (tx) =>
    tx
      .insert(plans)
      .values({ name: plan.name, ...settings })
      .onConflictDoUpdate({ target: plans.name, set: settings }),
  );
  return { name: plan.name, ...settings };
}

/**
 * Puts each Account on `plan`. Its Workspaces stay even if the plan allows fewer: the limit only
 * stops new ones.
 */
export async function setPlan(
  db: Database,
  plan: string,
  accountIds: readonly string[],
): Promise<{ assigned: number }> {
  for (const accountId of accountIds) {
    if (!isUuid(accountId)) throw new Error(`Not an Account ID: ${accountId}`);
  }
  const [found] = await asOperator(db, (tx) =>
    tx.select({ name: plans.name }).from(plans).where(eq(plans.name, plan)),
  );
  if (!found) throw new Error(`No plan "${plan}": define it first`);
  let assigned = 0;
  for (const accountId of accountIds) {
    const rows = await withAccount(db, accountId, (tx) =>
      tx
        .update(accounts)
        .set({ plan })
        .where(eq(accounts.id, accountId))
        .returning({ id: accounts.id }),
    );
    if (!rows.length) throw new Error(`No Account ${accountId}`);
    assigned++;
  }
  return { assigned };
}

const USAGE = [
  "Usage:",
  "  set-plan define <plan> --monthly <emails> --daily <emails> --workspaces <count>",
  "                 [--templates <count>] [--editors <count>]   (left out: no limit)",
  "  set-plan assign <plan> <account-id> [<account-id> ...]",
].join("\n");

/** What `src/set-plan.ts` runs with the operator's arguments; returns what to print. */
export async function runPlanScript(
  db: Database,
  argv: readonly string[],
): Promise<{ defined: PlanSettings } | { assigned: number }> {
  const [command, plan, ...rest] = argv;
  if (command === "assign" && plan && rest.length > 0) return setPlan(db, plan, rest);
  if (command === "define" && plan) {
    const { values } = parseArgs({
      args: rest,
      options: {
        monthly: { type: "string" },
        daily: { type: "string" },
        workspaces: { type: "string" },
        templates: { type: "string" },
        editors: { type: "string" },
      },
      strict: true,
    });
    type Flag = "monthly" | "daily" | "workspaces" | "templates" | "editors";
    const number = (flag: Flag) => {
      const text = values[flag];
      if (text === undefined || !/^\d+$/.test(text)) {
        throw new Error(`--${flag} takes a whole number of at least 1\n${USAGE}`);
      }
      return Number(text);
    };
    // A limit left out is no limit.
    const limit = (flag: Flag) => (values[flag] === undefined ? null : number(flag));
    return {
      defined: await definePlan(db, {
        name: plan,
        monthlyAllowance: number("monthly"),
        dailyCap: number("daily"),
        workspaces: number("workspaces"),
        templates: limit("templates"),
        editors: limit("editors"),
      }),
    };
  }
  throw new Error(USAGE);
}
