/**
 * Notifications by email (docs/adr/0065): Livery's own mail telling a person something happened.
 *
 * - **Who**: each event names the people it's for (the Workspace's Managers, whoever asked, the
 *   Account's Owners). Anyone who turned its kind off gets nothing, and nothing waits for them.
 * - **Batching**: at most one email of a kind goes to a person in 10 minutes. The first goes at
 *   once; what happens after it waits, and the next email, once the 10 minutes are up, lists
 *   every one. A request that notifies sends what's due itself; the worker's round
 *   (`NOTIFICATION_ROUND`, every minute) sends what waited, when no request comes to.
 * - **What**: short and plain, from Livery, with one button to the page it's about (or, for
 *   several, the page that lists them), and a link to turn them off.
 *
 * A notification is best-effort: a transport that refuses it is logged, never the request's
 * failure, and it isn't sent again.
 */
import {
  NOTIFICATION_BATCH_MINUTES,
  NOTIFICATION_KINDS,
  type NotificationKind,
  type NotificationSettings,
} from "@livery/contract";
import { and, asc, eq, inArray, isNull, lt, max, sql } from "drizzle-orm";
import type { Mailer, Person } from "./auth/better-auth.ts";
import { dueNotifications, withPerson, type Database, type WorkspaceTx } from "./db/client.ts";
import { findMember } from "./auth/middleware.ts";
import { notifications, notificationSettings, type NotificationItem } from "./db/schema.ts";
import { accountRoleOf } from "./workspaces.ts";

export type { NotificationItem };

const WINDOW_MS = NOTIFICATION_BATCH_MINUTES * 60 * 1000;
/** Sent rows are kept this long: long enough to count the 10 minutes, no longer. */
const KEEP_SENT_MS = 24 * 60 * 60 * 1000;

/** The worker's queue, and when pg-boss schedules it: every minute. */
export const NOTIFICATION_ROUND = { queue: "notification-round", cron: "* * * * *" } as const;

/** How each kind's email reads: its button, and its subject when it lists several. */
const KINDS: Record<
  NotificationKind,
  { button: string; several: string; listed: (n: number) => string; why: string }
> = {
  publish_requested: {
    button: "Review",
    several: "Review them",
    listed: (n) => `${String(n)} changes are waiting for you to publish`,
    why: "you can publish in a workspace where someone asked",
  },
  change_live: {
    button: "Open it",
    several: "Open Livery",
    listed: (n) => `${String(n)} of your changes are live`,
    why: "you asked a Manager to publish these changes",
  },
  request_declined: {
    button: "Open it",
    several: "Open Livery",
    listed: (n) => `${String(n)} of your changes were declined`,
    why: "you asked a Manager to publish these changes",
  },
  common_updated: {
    button: "Compare",
    several: "See them",
    listed: (n) => `${String(n)} emails you have your own version of were updated`,
    why: "you're a Manager of a workspace with its own version",
  },
  plan_usage: {
    button: "See your plan",
    several: "See your plans",
    listed: (n) => `${String(n)} of your accounts used 80% of this month's emails`,
    why: "you're an Owner of the account",
  },
};

export interface NotificationOptions {
  /** The clock: when the 10 minutes start and end. */
  now?: () => Date;
}

export function createNotifications(
  db: Database,
  mailer: Mailer,
  options: NotificationOptions = {},
) {
  const now = options.now ?? (() => new Date());

  /**
   * Sends the person's waiting notifications of `kind` as one email, unless one went out in the
   * last 10 minutes. Returns whether it sent one.
   */
  async function deliver(userId: string, kind: NotificationKind): Promise<boolean> {
    await dropOutgrown(userId, kind);
    const at = now();
    const due = await withPerson(db, userId, async (tx) => {
      // One sender at a time per person and kind, so two can't both send the same rows.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${userId}:${kind}`}))`);
      const mine = and(eq(notifications.userId, userId), eq(notifications.kind, kind));
      if (!(await isOn(tx, userId, kind))) {
        await tx.delete(notifications).where(and(mine, isNull(notifications.sentAt)));
        return [];
      }
      await tx
        .delete(notifications)
        .where(and(mine, lt(notifications.sentAt, new Date(at.getTime() - KEEP_SENT_MS))));
      const [last] = await tx
        .select({ at: max(notifications.sentAt) })
        .from(notifications)
        .where(mine);
      if (last?.at && at.getTime() - last.at.getTime() < WINDOW_MS) return [];
      const waiting = await tx
        .select()
        .from(notifications)
        .where(and(mine, isNull(notifications.sentAt)))
        .orderBy(asc(notifications.createdAt), asc(notifications.id));
      if (waiting.length === 0) return [];
      await tx
        .update(notifications)
        .set({ sentAt: at })
        .where(
          inArray(
            notifications.id,
            waiting.map((row) => row.id),
          ),
        );
      return waiting;
    });
    if (due.length === 0) return false;
    const address = due.at(-1)!.address;
    await mailer.send({
      to: address,
      ...composeNotification(
        kind,
        due.map((row) => row.item),
      ),
    });
    return true;
  }

  /**
   * Deletes the person's waiting rows of `kind` they no longer get: a Manager's after they were
   * demoted or removed, an Owner's after they stopped being one. Checked outside the sending
   * transaction, since each check reads in a Workspace's or Account's own.
   */
  async function dropOutgrown(userId: string, kind: NotificationKind): Promise<void> {
    const mine = and(
      eq(notifications.userId, userId),
      eq(notifications.kind, kind),
      isNull(notifications.sentAt),
    );
    const waiting = await withPerson(db, userId, (tx) =>
      tx.select({ id: notifications.id, item: notifications.item }).from(notifications).where(mine),
    );
    const outgrown: string[] = [];
    for (const { id, item } of waiting) {
      if (item.for && !(await stillFor(db, userId, item.for))) outgrown.push(id);
    }
    if (outgrown.length === 0) return;
    await withPerson(db, userId, (tx) =>
      tx.delete(notifications).where(and(mine, inArray(notifications.id, outgrown))),
    );
  }

  async function deliverLogged(userId: string, kind: NotificationKind): Promise<boolean> {
    try {
      return await deliver(userId, kind);
    } catch (error) {
      // What happened still happened: the editor shows it either way.
      console.error(error);
      return false;
    }
  }

  return {
    /**
     * Tells each of `people` about `item`, unless they turned `kind` off: at once, or in the
     * next email of its kind when one went to them in the last 10 minutes. Never throws.
     */
    async notify(
      kind: NotificationKind,
      people: readonly Person[],
      item: NotificationItem,
    ): Promise<void> {
      for (const person of people) {
        try {
          const kept = await withPerson(db, person.userId, async (tx) => {
            if (!(await isOn(tx, person.userId, kind))) return false;
            await tx.insert(notifications).values({
              userId: person.userId,
              kind,
              address: person.email,
              item,
              createdAt: now(),
            });
            return true;
          });
          if (kept) await deliverLogged(person.userId, kind);
        } catch (error) {
          console.error(error);
        }
      }
    },

    /**
     * The worker's round: sends every person's waiting notifications whose 10 minutes are up,
     * one email per person and kind. Returns how many emails it sent.
     */
    async round(): Promise<number> {
      let sent = 0;
      for (const { userId, kind } of await dueNotifications(
        db,
        new Date(now().getTime() - WINDOW_MS),
      )) {
        if (!isKind(kind)) continue;
        if (await deliverLogged(userId, kind)) sent++;
      }
      return sent;
    },

    async settingsOf(userId: string): Promise<NotificationSettings> {
      return withPerson(db, userId, (tx) => readSettings(tx, userId));
    },

    /** Turns the kinds named on or off; the rest stay as they are. */
    async updateSettings(
      userId: string,
      changes: Partial<NotificationSettings>,
    ): Promise<NotificationSettings> {
      return withPerson(db, userId, async (tx) => {
        for (const kind of NOTIFICATION_KINDS) {
          const on = changes[kind];
          if (on === undefined) continue;
          await tx
            .insert(notificationSettings)
            .values({ userId, kind, on })
            .onConflictDoUpdate({
              target: [notificationSettings.userId, notificationSettings.kind],
              set: { on, updatedAt: new Date() },
            });
          if (!on) {
            // Turned off: what was waiting won't go either.
            await tx
              .delete(notifications)
              .where(
                and(
                  eq(notifications.userId, userId),
                  eq(notifications.kind, kind),
                  isNull(notifications.sentAt),
                ),
              );
          }
        }
        return readSettings(tx, userId);
      });
    },
  };
}

export type Notifications = ReturnType<typeof createNotifications>;

async function isOn(tx: WorkspaceTx, userId: string, kind: NotificationKind) {
  const [row] = await tx
    .select({ on: notificationSettings.on })
    .from(notificationSettings)
    .where(and(eq(notificationSettings.userId, userId), eq(notificationSettings.kind, kind)));
  return row?.on ?? true;
}

/** Whether the person still has the place a notification was for. */
async function stillFor(
  db: Database,
  userId: string,
  place: NonNullable<NotificationItem["for"]>,
): Promise<boolean> {
  if ("accountId" in place) {
    return (await accountRoleOf(db, place.accountId, userId))?.role === "owner";
  }
  const member = await findMember(db, place.workspaceId, { userId });
  return place.role === "member" ? member !== undefined : member?.role === "manager";
}

function isKind(kind: string): kind is NotificationKind {
  return (NOTIFICATION_KINDS as readonly string[]).includes(kind);
}

async function readSettings(tx: WorkspaceTx, userId: string): Promise<NotificationSettings> {
  const rows = await tx
    .select({ kind: notificationSettings.kind, on: notificationSettings.on })
    .from(notificationSettings)
    .where(eq(notificationSettings.userId, userId));
  const off = new Set(rows.filter((row) => !row.on).map((row) => row.kind));
  return Object.fromEntries(
    NOTIFICATION_KINDS.map((kind) => [kind, !off.has(kind)]),
  ) as NotificationSettings;
}

/**
 * The worker's job handler: one round, sending what waited through `mailer` (Livery's own mail).
 * Resolves to how many emails it sent.
 */
export function notificationRound(
  db: Database,
  mailer: Mailer,
  options: NotificationOptions = {},
): () => Promise<number> {
  const notifier = createNotifications(db, mailer, options);
  return async () => {
    const sent = await notifier.round();
    // Every minute: quiet unless it sent something.
    if (sent > 0) console.log(JSON.stringify({ job: NOTIFICATION_ROUND.queue, sent }));
    return sent;
  };
}

const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/**
 * One email about `items` (oldest first), of one kind: one item's own subject, sentence and
 * button, or several listed under one subject with a button to the page listing them all (their
 * own page, when they share it; else the editor's start).
 */
export function composeNotification(
  kind: NotificationKind,
  items: readonly NotificationItem[],
): { subject: string; text: string; html: string } {
  const look = KINDS[kind];
  const [first] = items;
  if (!first) throw new Error("A notification needs something to say");
  const one = items.length === 1;
  const subject = one ? first.subject : look.listed(items.length);
  const hubs = new Set(items.map((item) => item.hub));
  const link = one ? first.url : hubs.size === 1 ? first.hub : new URL("/", first.hub).href;
  const button = one ? look.button : look.several;
  const settings = new URL("/notifications", first.hub).href;
  const footer = `You get this because ${look.why}. Turn these emails off in Livery: ${settings}`;

  const text = [
    subject,
    "",
    ...(one ? [first.text] : items.map((item) => `- ${item.subject}`)),
    "",
    `${button}: ${link}`,
    "",
    "--",
    footer,
  ].join("\n");

  const body = one
    ? `<p style="margin:0 0 24px">${escape(first.text)}</p>`
    : `<ul style="margin:0 0 24px;padding-left:20px">${items
        .map((item) => `<li style="margin:0 0 6px">${escape(item.subject)}</li>`)
        .join("")}</ul>`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(subject)}</title></head>
<body style="margin:0;padding:0;background:#f4f4f5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:8px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b;font-size:15px;line-height:1.5">
<tr><td style="padding:24px 32px 0;font-size:16px;font-weight:600;letter-spacing:-0.01em">Livery</td></tr>
<tr><td style="padding:16px 32px 32px">
<h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;font-weight:600">${escape(subject)}</h1>
${body}
<a href="${escape(link)}" style="display:inline-block;background:#18181b;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:6px">${escape(button)}</a>
</td></tr>
</table>
<p style="max-width:520px;margin:16px auto 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.5;color:#71717a">You get this because ${escape(look.why)}. <a href="${escape(settings)}" style="color:#71717a">Turn these emails off</a>.</p>
</td></tr></table>
</body></html>`;
  return { subject, text, html };
}
