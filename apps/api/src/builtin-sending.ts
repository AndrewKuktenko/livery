/**
 * Built-in sending's guards and own domains (docs/adr/0059), what `POST /v1/send` asks before it
 * hands an email to Livery's SES:
 *
 * - **From**: `<workspace slug>@<built-in domain>` until a Sending domain is verified, then the
 *   address chosen for it: the Workspace's own domain's, else its Account's (docs/adr/0078), which
 *   every Workspace of the Account sends from.
 * - **The plan** (docs/adr/0054): an Account's Workspaces send at most its plan's monthly
 *   allowance a UTC month (429 `quota_reached`) and its daily cap a UTC day; the send that
 *   reaches 80% of the allowance emails its Owners, once a month.
 * - **The daily cap**: an Account's Workspaces send at most 100 emails a UTC day from Livery's
 *   address until the Account's domain is verified; emails from a verified domain don't count.
 * - **The pause**: SES's bounce and complaint notifications arrive at a signed SNS webhook
 *   (`POST /webhooks/ses`). Above 5% bounces or 0.1% complaints over the last 7 days (once the
 *   Account sent at least 20 emails in them), the Account's built-in sending is paused
 *   (`sending_paused`) and its Owners are emailed. The operator script `resume-sending` resumes it.
 *
 * Own domains are SES identities (`SendingIdentities`, a fake in tests and development): Livery
 * shows the DNS records, and the worker (`sending-domain-check.ts`) and the editor check until
 * SES finds them.
 */
import type {
  AccountSendingDomainStatus,
  BuiltinSendingStatus,
  DnsRecord,
  SendingPauseReason,
} from "@livery/contract";
import { isUuid, UNVERIFIED_DAILY_CAP } from "@livery/contract";
import { and, count, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { Mailer } from "./auth/better-auth.ts";
import { withAccount, withWorkspace, type Database, type WorkspaceTx } from "./db/client.ts";
import { accounts, sendingDomains, sendingEvents, workspaces } from "./db/schema.ts";
import { IdentityError, type SendingIdentities } from "./mail/ses-identities.ts";
import { monthOf, noticeThreshold, planOf, sendsCounted } from "./plans.ts";
import { SnsError, snsVerifier, type SnsVerifier } from "./mail/sns.ts";
import { SendingError } from "./sending-error.ts";

export interface BuiltinSendingSettings {
  /** Built-in sending's domain: each Workspace sends as `<slug>@<this>` until verified. */
  builtinDomain: string;
  /** Livery's SES identities, for own domains. Without them, own domains answer 503. */
  identities?: SendingIdentities;
  /**
   * The SNS topic SES publishes built-in sending's bounces and complaints to, and the `fetch`
   * that reads its signing certificates and confirms the subscription. Without it the webhook
   * answers 404.
   */
  notifications?: { topicArn: string; fetch?: typeof fetch };
  now: () => Date;
}

/**
 * Livery's own mail, to tell an Account's Owners their sending is paused, or (a notification,
 * docs/adr/0065) that it used 80% of its plan's monthly allowance.
 */
export interface OwnerMail {
  mailer: Mailer;
  /** The Account's Owners' email addresses. */
  ownersOf(accountId: string): Promise<string[]>;
  /** Tells the Owners who didn't turn it off that the Account used 80%. Never throws. */
  nearAllowance(near: AllowanceNotice): Promise<void>;
}

/** An Account that just reached 80% of its monthly allowance, for its Owners' email. */
export interface AllowanceNotice {
  accountId: string;
  name: string;
  sent: number;
  allowance: number;
  resetsAt: Date;
}

const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
const DATE = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const amount = (n: number) => n.toLocaleString("en-US");

/** The subdomain each own domain's MAIL FROM is: bounces come back to SES through it. */
export const MAIL_FROM_LABEL = "livery";
/** The rates above which built-in sending pauses, and the window they're measured over. */
export const PAUSE_RULES = {
  bounceRate: 0.05,
  complaintRate: 0.001,
  days: 7,
  /** Fewer emails than this in the window say too little: a typo in a first test isn't abuse. */
  minimumSent: 20,
} as const;
const DAY_MS = 24 * 60 * 60 * 1000;

type DomainRow = typeof sendingDomains.$inferSelect;

/**
 * Whose Sending domain: a Workspace's own, or its Account's (`workspaceId` null, docs/adr/0078).
 * Read and written in that one's own transaction.
 */
export interface DomainScope {
  accountId: string;
  workspaceId: string | null;
}

/** Where a domain is set up from: a Workspace's Sending page, or its Account's. */
export type DomainOwner = { workspaceId: string } | { accountId: string };

/** What a domain write answers for `O`: the Workspace's built-in sending, or the Account's domain. */
type StatusFor<O extends DomainOwner> = O extends { accountId: string }
  ? AccountSendingDomainStatus
  : BuiltinSendingStatus;

function inScope<T>(db: Database, scope: DomainScope, fn: (tx: WorkspaceTx) => Promise<T>) {
  return scope.workspaceId === null
    ? withAccount(db, scope.accountId, fn)
    : withWorkspace(db, scope.workspaceId, fn);
}

function sameScope(scope: DomainScope) {
  return scope.workspaceId === null
    ? and(isNull(sendingDomains.workspaceId), eq(sendingDomains.accountId, scope.accountId))
    : eq(sendingDomains.workspaceId, scope.workspaceId);
}

/** What a send from built-in sending may use: its address, and a way to give its place back. */
export interface BuiltinTicket {
  address: string;
  ownDomain: boolean;
  /** The send didn't go out: it no longer counts toward the cap or the rates. */
  release(): Promise<void>;
}

export function createBuiltinSending(
  db: Database,
  settings: BuiltinSendingSettings,
  ownerMail: OwnerMail,
) {
  const { now, identities } = settings;
  const verifier: SnsVerifier | undefined = settings.notifications
    ? snsVerifier(settings.notifications)
    : undefined;
  const liveryDomains = parentOf(settings.builtinDomain);

  function liveryAddress(slug: string): string {
    const local = slug.toLowerCase().replaceAll(/[^a-z0-9-]+/g, "-") || "workspace";
    return `${local}@${settings.builtinDomain}`;
  }

  /** Today's sends from Livery's own address: what the daily cap until verified counts. */
  async function sentToday(tx: WorkspaceTx, accountId: string): Promise<number> {
    return (await sendsCounted(tx, accountId, now())).todayFromLivery;
  }

  async function status(workspaceId: string): Promise<BuiltinSendingStatus> {
    return withWorkspace(db, workspaceId, async (tx) => {
      const workspace = await workspaceOf(tx, workspaceId);
      const { own, account, using } = await domainsOf(tx, workspace.accountId, workspaceId);
      const livery = liveryAddress(workspace.slug);
      return {
        sendsFrom: using?.fromAddress ?? livery,
        liveryAddress: livery,
        domain: own ? toSendingDomain(own) : null,
        accountDomain: account
          ? { domain: account.domain, fromAddress: account.fromAddress, status: account.status }
          : null,
        dailyCap: using
          ? null
          : { limit: UNVERIFIED_DAILY_CAP, sentToday: await sentToday(tx, workspace.accountId) },
        paused: pausedOf(workspace),
        domainsAvailable: identities !== undefined,
      };
    });
  }

  async function accountStatus(accountId: string): Promise<AccountSendingDomainStatus> {
    return withAccount(db, accountId, async (tx) => {
      const [account] = await tx
        .select({ pausedAt: accounts.sendingPausedAt, pausedReason: accounts.sendingPausedReason })
        .from(accounts)
        .where(eq(accounts.id, accountId));
      const domain = await domainOf(tx, { accountId, workspaceId: null });
      return {
        domain: domain ? toSendingDomain(domain) : null,
        dailyCap:
          domain?.status === "verified"
            ? null
            : { limit: UNVERIFIED_DAILY_CAP, sentToday: await sentToday(tx, accountId) },
        paused: account ? pausedOf(account) : null,
        domainsAvailable: identities !== undefined,
      };
    });
  }

  /** The scope a domain set up from `owner` is in. */
  async function scopeOf(owner: DomainOwner): Promise<DomainScope> {
    if ("accountId" in owner) return { accountId: owner.accountId, workspaceId: null };
    const { accountId } = await withWorkspace(db, owner.workspaceId, (tx) =>
      workspaceOf(tx, owner.workspaceId),
    );
    return { accountId, workspaceId: owner.workspaceId };
  }

  async function statusOf<O extends DomainOwner>(owner: O): Promise<StatusFor<O>> {
    const answer =
      "accountId" in owner ? await accountStatus(owner.accountId) : await status(owner.workspaceId);
    return answer as StatusFor<O>;
  }

  function requireIdentities(): SendingIdentities {
    if (!identities) {
      throw new SendingError(
        503,
        "sending_unavailable",
        "Own domains aren't switched on for this Livery's built-in sending",
      );
    }
    return identities;
  }

  async function forget(scope: DomainScope) {
    await inScope(db, scope, (tx) => tx.delete(sendingDomains).where(sameScope(scope)));
  }

  /**
   * Starts sending from `fromAddress`: its domain gets an SES identity and DNS records to add.
   * The same domain again only changes the address.
   */
  async function setDomain(owner: DomainOwner, fromAddress: string): Promise<void> {
    const ses = requireIdentities();
    const scope = await scopeOf(owner);
    const [local, rawDomain] = splitAddress(fromAddress);
    const domain = rawDomain.toLowerCase();
    const address = `${local}@${domain}`;
    if (domain === liveryDomains || domain.endsWith(`.${liveryDomains}`)) {
      throw new SendingError(
        422,
        "domain_not_allowed",
        "That's Livery's own domain: use one of yours",
      );
    }
    const { existing, accountDomain } = await inScope(db, scope, async (tx) => ({
      existing: await domainOf(tx, scope),
      accountDomain:
        scope.workspaceId === null
          ? undefined
          : await domainOf(tx, { accountId: scope.accountId, workspaceId: null }),
    }));
    if (existing && existing.domain === domain && existing.status !== "failed") {
      await inScope(db, scope, (tx) =>
        tx.update(sendingDomains).set({ fromAddress: address }).where(sameScope(scope)),
      );
      return;
    }
    if (accountDomain && accountDomain.domain === domain && accountDomain.status !== "failed") {
      throw new SendingError(
        409,
        "domain_in_use",
        `${domain} is your account's domain already: this workspace sends from it`,
      );
    }
    const pending = {
      domain,
      fromAddress: address,
      status: "pending" as const,
      dkimTokens: [],
      dkimStatus: "pending" as const,
      mailFromStatus: "pending" as const,
      mailFromMx: ses.mailFromMx,
      checkedAt: null,
      verifiedAt: null,
      createdAt: now(),
    };
    try {
      // Claim the domain first: the unique index refuses one another Account or Workspace uses.
      await inScope(db, scope, async (tx) => {
        if (existing) await tx.update(sendingDomains).set(pending).where(sameScope(scope));
        else await tx.insert(sendingDomains).values({ ...scope, ...pending });
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw new SendingError(
        409,
        "domain_in_use",
        `${domain} is already set up in another Livery account or workspace`,
      );
    }
    // The domain it replaces stops being this one's. A failed one's identity may be another's
    // by now: leave that alone.
    if (existing && existing.status !== "failed" && existing.domain !== domain) {
      await ses.remove(existing.domain);
    }
    try {
      const identity = await ses.create(domain, `${MAIL_FROM_LABEL}.${domain}`);
      await inScope(db, scope, (tx) =>
        tx
          .update(sendingDomains)
          .set({
            dkimTokens: identity.dkimTokens,
            dkimStatus: identity.dkimStatus,
            mailFromStatus: identity.mailFromStatus,
            ...(identity.verified && { status: "verified", verifiedAt: now() }),
            checkedAt: now(),
          })
          .where(sameScope(scope)),
      );
    } catch (error) {
      if (!(error instanceof IdentityError)) throw error;
      await forget(scope);
      throw new SendingError(502, "delivery_failed", error.message);
    }
  }

  return {
    status,
    accountStatus,

    /**
     * Before a built-in send: refuses a paused Account (409 `sending_paused`), one past its plan's
     * allowance for the month (429 `quota_reached`) or its plan's cap for today (429
     * `daily_cap_reached`), and, from Livery's address, one at today's 100 until a domain is
     * verified (429 `unverified_domain_cap_reached`). Counts the send.
     */
    async reserve(workspaceId: string): Promise<BuiltinTicket> {
      const ticket = await withWorkspace(db, workspaceId, async (tx) => {
        const workspace = await workspaceOf(tx, workspaceId);
        if (workspace.pausedAt) {
          throw new SendingError(
            409,
            "sending_paused",
            workspace.pausedReason === "complaints"
              ? "Livery paused this account's sending: too many people marked its emails as spam. Its Owner has an email about it"
              : "Livery paused this account's sending: too many of its emails bounced. Its Owner has an email about it",
          );
        }
        const { account, using } = await domainsOf(tx, workspace.accountId, workspaceId);
        const ownDomain = using !== undefined;
        // The Account's domain verified lifts the Account-wide cap (docs/adr/0078).
        const capped = account?.status !== "verified";
        // One send at a time per Account here, so two can't both take the last place.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${workspace.accountId}))`);
        const plan = await planOf(tx, workspace.accountId);
        const sent = await sendsCounted(tx, workspace.accountId, now());
        const { start, next } = monthOf(now());
        if (sent.month >= plan.monthlyAllowance) {
          throw new SendingError(
            429,
            "quota_reached",
            `This account sent the ${amount(plan.monthlyAllowance)} emails its plan includes for ${MONTH.format(start)}. Sending starts again on ${DATE.format(next)} (UTC)`,
          );
        }
        if (sent.today >= plan.dailyCap) {
          throw new SendingError(
            429,
            "daily_cap_reached",
            `This account's plan sends at most ${amount(plan.dailyCap)} emails a day. Sending starts again at midnight UTC`,
          );
        }
        if (capped && !ownDomain && sent.todayFromLivery >= UNVERIFIED_DAILY_CAP) {
          throw new SendingError(
            429,
            "unverified_domain_cap_reached",
            `Emails from Livery's address are limited to ${String(UNVERIFIED_DAILY_CAP)} a day for each account until you verify your own domain`,
          );
        }
        // The first send at 80% of the month's allowance tells the Owners, once a month.
        const counted = sent.month + 1;
        let near: AllowanceNotice | undefined;
        if (counted >= noticeThreshold(plan.monthlyAllowance)) {
          const marked = await tx
            .update(accounts)
            .set({ allowanceNoticeAt: now() })
            .where(
              and(
                eq(accounts.id, workspace.accountId),
                or(isNull(accounts.allowanceNoticeAt), lt(accounts.allowanceNoticeAt, start)),
              ),
            )
            .returning({ id: accounts.id });
          if (marked.length) {
            near = {
              accountId: workspace.accountId,
              name: plan.accountName,
              sent: counted,
              allowance: plan.monthlyAllowance,
              resetsAt: next,
            };
          }
        }
        const [event] = await tx
          .insert(sendingEvents)
          .values({
            accountId: workspace.accountId,
            workspaceId,
            kind: "sent",
            ownDomain,
            createdAt: now(),
          })
          .returning({ id: sendingEvents.id });
        return {
          address: using?.fromAddress ?? liveryAddress(workspace.slug),
          ownDomain,
          eventId: event!.id,
          near,
        };
      });
      // The Owners hear of it (docs/adr/0054); the Plan page shows the notice either way.
      if (ticket.near) await ownerMail.nearAllowance(ticket.near);
      return {
        address: ticket.address,
        ownDomain: ticket.ownDomain,
        release: async () => {
          await withWorkspace(db, workspaceId, (tx) =>
            tx.delete(sendingEvents).where(eq(sendingEvents.id, ticket.eventId)),
          );
        },
      };
    },

    /** Sets up a Workspace's own domain, or its Account's, and answers how it now sends. */
    async setDomain<O extends DomainOwner>(owner: O, fromAddress: string): Promise<StatusFor<O>> {
      await setDomain(owner, fromAddress);
      return statusOf(owner);
    },

    /** Asks SES now whether the domain's records are in place; undefined without a domain. */
    async checkDomain<O extends DomainOwner>(owner: O): Promise<StatusFor<O> | undefined> {
      const ses = requireIdentities();
      if ((await refreshDomain(db, await scopeOf(owner), ses, now)) === undefined) return undefined;
      return statusOf(owner);
    },

    /** Stops sending from the domain, and deletes its identity. */
    async removeDomain<O extends DomainOwner>(owner: O): Promise<StatusFor<O>> {
      const ses = requireIdentities();
      const scope = await scopeOf(owner);
      const row = await inScope(db, scope, (tx) => domainOf(tx, scope));
      if (row && row.status !== "failed") await ses.remove(row.domain);
      if (row) await forget(scope);
      return statusOf(owner);
    },

    /**
     * `POST /webhooks/ses`: an SNS message from the notifications topic. Confirms the topic's
     * subscription, and counts each permanent bounce and complaint against its Account, pausing
     * it above the rates. Anything not signed by SNS for that topic is refused.
     */
    async notification(body: string): Promise<{ status: 200 | 403 | 404; code?: string }> {
      if (!verifier || !settings.notifications) return { status: 404, code: "not_found" };
      let message;
      try {
        message = await verifier.verify(body);
      } catch (error) {
        if (error instanceof SnsError) return { status: 403, code: "invalid_signature" };
        throw error;
      }
      if (message.Type === "SubscriptionConfirmation") {
        const fetchFn = settings.notifications.fetch ?? globalThis.fetch;
        const confirmed = await fetchFn(message.SubscribeURL!);
        if (!confirmed.ok)
          throw new Error(`Confirming the subscription answered ${confirmed.status}`);
        return { status: 200 };
      }
      if (message.Type !== "Notification") return { status: 200 };
      const event = sesEvent(message.Message);
      if (!event) return { status: 200 };
      const paused = await withWorkspace(db, event.workspaceId, async (tx) => {
        const [workspace] = await tx
          .select({ accountId: workspaces.accountId })
          .from(workspaces)
          .where(eq(workspaces.id, event.workspaceId));
        if (!workspace) return undefined;
        const inserted = await tx
          .insert(sendingEvents)
          .values({
            accountId: workspace.accountId,
            workspaceId: event.workspaceId,
            kind: event.kind,
            notificationId: message.MessageId,
            createdAt: now(),
          })
          .onConflictDoNothing()
          .returning({ id: sendingEvents.id });
        if (!inserted.length) return undefined;
        return pauseIfAbove(tx, workspace.accountId);
      });
      if (paused) await tellOwners(paused);
      return { status: 200 };
    },
  };

  /** Pauses the Account when its last 7 days are above a rate; returns what to tell its Owners. */
  async function pauseIfAbove(tx: WorkspaceTx, accountId: string) {
    const [account] = await tx
      .select({ name: accounts.name, pausedAt: accounts.sendingPausedAt })
      .from(accounts)
      .where(eq(accounts.id, accountId));
    if (!account || account.pausedAt) return undefined;
    const rows = await tx
      .select({ kind: sendingEvents.kind, total: count() })
      .from(sendingEvents)
      .where(
        and(
          eq(sendingEvents.accountId, accountId),
          gte(sendingEvents.createdAt, new Date(now().getTime() - PAUSE_RULES.days * DAY_MS)),
        ),
      )
      .groupBy(sendingEvents.kind);
    const totals = { sent: 0, bounce: 0, complaint: 0 };
    for (const row of rows) totals[row.kind] = row.total;
    if (totals.sent < PAUSE_RULES.minimumSent) return undefined;
    const reason: SendingPauseReason | undefined =
      totals.complaint / totals.sent > PAUSE_RULES.complaintRate
        ? "complaints"
        : totals.bounce / totals.sent > PAUSE_RULES.bounceRate
          ? "bounces"
          : undefined;
    if (!reason) return undefined;
    await tx
      .update(accounts)
      .set({ sendingPausedAt: now(), sendingPausedReason: reason })
      .where(eq(accounts.id, accountId));
    return { accountId, name: account.name, reason, ...totals };
  }

  async function tellOwners(paused: {
    accountId: string;
    name: string;
    reason: SendingPauseReason;
    sent: number;
    bounce: number;
    complaint: number;
  }) {
    const what =
      paused.reason === "complaints"
        ? `${String(paused.complaint)} of the ${String(paused.sent)} emails it sent in the last 7 days were marked as spam, above the 0.1% inboxes accept`
        : `${String(paused.bounce)} of the ${String(paused.sent)} emails it sent in the last 7 days bounced, above the 5% inboxes accept`;
    const text = [
      `Livery paused sending for ${paused.name}: ${what}.`,
      "",
      "Until it's resumed, Livery doesn't send the emails your apps send through it. Emails through your own email provider aren't affected.",
      "",
      paused.reason === "complaints"
        ? "Check that everyone you email asked for it, then contact Livery support to resume sending."
        : "Check your recipient lists for old or mistyped addresses, then contact Livery support to resume sending.",
    ].join("\n");
    for (const to of await ownerMail.ownersOf(paused.accountId)) {
      await ownerMail.mailer.send({
        to,
        subject: `Livery paused sending for ${paused.name}`,
        text,
      });
    }
  }
}

export type BuiltinSending = ReturnType<typeof createBuiltinSending>;

/** The Workspace's slug and Account, and whether the Account's sending is paused. */
async function workspaceOf(tx: WorkspaceTx, workspaceId: string) {
  const [row] = await tx
    .select({
      slug: workspaces.slug,
      accountId: workspaces.accountId,
      pausedAt: accounts.sendingPausedAt,
      pausedReason: accounts.sendingPausedReason,
    })
    .from(workspaces)
    .innerJoin(accounts, eq(accounts.id, workspaces.accountId))
    .where(eq(workspaces.id, workspaceId));
  if (!row) throw new Error(`No Workspace ${workspaceId}`);
  return row;
}

async function domainOf(tx: WorkspaceTx, scope: DomainScope): Promise<DomainRow | undefined> {
  const [row] = await tx.select().from(sendingDomains).where(sameScope(scope));
  return row;
}

/**
 * A Workspace's own domain and its Account's, and the one it sends from: its own once verified,
 * else the Account's once verified (docs/adr/0078).
 */
async function domainsOf(tx: WorkspaceTx, accountId: string, workspaceId: string) {
  const own = await domainOf(tx, { accountId, workspaceId });
  const account = await domainOf(tx, { accountId, workspaceId: null });
  const using =
    own?.status === "verified" ? own : account?.status === "verified" ? account : undefined;
  return { own, account, using };
}

function pausedOf(row: { pausedAt: Date | null; pausedReason: SendingPauseReason | null }) {
  return row.pausedAt && row.pausedReason
    ? { since: row.pausedAt.toISOString(), reason: row.pausedReason }
    : null;
}

/**
 * Asks SES about a Workspace's or an Account's domain and stores the answer. A failed domain
 * stays failed: its identity may belong to another by now. The worker's job and the editor's
 * check both use it.
 */
export async function refreshDomain(
  db: Database,
  scope: DomainScope,
  identities: SendingIdentities,
  now: () => Date = () => new Date(),
): Promise<DomainRow["status"] | undefined> {
  const row = await inScope(db, scope, (tx) => domainOf(tx, scope));
  if (!row || row.status === "failed") return row?.status;
  const identity = await identities.get(row.domain);
  const next = !identity
    ? ("failed" as const)
    : identity.verified
      ? ("verified" as const)
      : identity.dkimStatus === "failed"
        ? ("failed" as const)
        : ("pending" as const);
  await inScope(db, scope, (tx) =>
    tx
      .update(sendingDomains)
      .set({
        status: next,
        ...(identity && {
          dkimTokens: identity.dkimTokens.length ? identity.dkimTokens : row.dkimTokens,
          dkimStatus: identity.dkimStatus,
          mailFromStatus: identity.mailFromStatus,
        }),
        verifiedAt: next === "verified" ? (row.verifiedAt ?? now()) : null,
        checkedAt: now(),
      })
      .where(sameScope(scope)),
  );
  return next;
}

/**
 * Resumes each paused Account's built-in sending, what the operator script `resume-sending` runs
 * once the Owner has dealt with the cause (docs/runbook.md). Its bounces and complaints so far are
 * forgotten, so the rates start over; its sends still count toward today's cap.
 */
export async function resumeSending(
  db: Database,
  accountIds: readonly string[],
): Promise<{ resumed: number }> {
  let resumed = 0;
  for (const accountId of accountIds) {
    if (!isUuid(accountId)) throw new Error(`Not an Account ID: ${accountId}`);
    await withAccount(db, accountId, async (tx) => {
      const rows = await tx
        .update(accounts)
        .set({ sendingPausedAt: null, sendingPausedReason: null })
        .where(and(eq(accounts.id, accountId), isNotNull(accounts.sendingPausedAt)))
        .returning({ id: accounts.id });
      if (!rows.length) return;
      resumed++;
      await tx
        .delete(sendingEvents)
        .where(
          and(
            eq(sendingEvents.accountId, accountId),
            inArray(sendingEvents.kind, ["bounce", "complaint"]),
          ),
        );
    });
  }
  return { resumed };
}

/** A domain row as the API shows it, with the DNS records to add. */
function toSendingDomain(row: DomainRow) {
  const mailFrom = `${MAIL_FROM_LABEL}.${row.domain}`;
  const records: DnsRecord[] = [
    ...row.dkimTokens.map((token) => ({
      type: "CNAME" as const,
      purpose: "dkim" as const,
      name: `${token}._domainkey.${row.domain}`,
      host: `${token}._domainkey`,
      value: `${token}.dkim.amazonses.com`,
      priority: null,
      status: row.dkimStatus,
    })),
    {
      type: "MX",
      purpose: "mail_from_mx",
      name: mailFrom,
      host: MAIL_FROM_LABEL,
      value: row.mailFromMx,
      priority: 10,
      status: row.mailFromStatus,
    },
    {
      type: "TXT",
      purpose: "mail_from_spf",
      name: mailFrom,
      host: MAIL_FROM_LABEL,
      value: "v=spf1 include:amazonses.com ~all",
      priority: null,
      status: row.mailFromStatus,
    },
    {
      type: "TXT",
      purpose: "dmarc",
      name: `_dmarc.${row.domain}`,
      host: "_dmarc",
      value: "v=DMARC1; p=none;",
      priority: null,
      status: "recommended",
    },
  ];
  return {
    domain: row.domain,
    fromAddress: row.fromAddress,
    status: row.status,
    records,
    createdAt: row.createdAt.toISOString(),
    checkedAt: row.checkedAt?.toISOString() ?? null,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
  };
}

/** A bounce or complaint SES published, and the Workspace its email's tags name. */
function sesEvent(text: string): { kind: "bounce" | "complaint"; workspaceId: string } | undefined {
  let event: {
    eventType?: string;
    notificationType?: string;
    bounce?: { bounceType?: string };
    mail?: { tags?: Record<string, string[]> };
  };
  try {
    event = JSON.parse(text) as typeof event;
  } catch {
    return undefined;
  }
  const type = event.eventType ?? event.notificationType;
  // Only permanent bounces count, as in SES's own bounce rate: a full inbox is no sign of abuse.
  const kind =
    type === "Bounce" && event.bounce?.bounceType === "Permanent"
      ? "bounce"
      : type === "Complaint"
        ? "complaint"
        : undefined;
  const workspaceId = event.mail?.tags?.workspace?.[0];
  if (!kind || !workspaceId || !isUuid(workspaceId)) return undefined;
  return { kind, workspaceId };
}

/** `mail.liverymail.com` → `liverymail.com`: every address under it is Livery's. */
function parentOf(domain: string): string {
  const labels = domain.toLowerCase().split(".");
  return labels.length > 2 ? labels.slice(1).join(".") : labels.join(".");
}

function splitAddress(address: string): [string, string] {
  const at = address.lastIndexOf("@");
  return [address.slice(0, at), address.slice(at + 1)];
}

function isUniqueViolation(error: unknown): boolean {
  for (let cause = error; cause; cause = (cause as { cause?: unknown }).cause) {
    if ((cause as { code?: unknown }).code === "23505") return true;
  }
  return false;
}
