/**
 * What each notification says and who gets it (docs/adr/0065), called by the routes once their
 * transaction has ended (never inside one: Better Auth's reads take a connection of their own).
 *
 * - "<Name> asked you to publish <email>": the Workspace's own Managers, but never whoever
 *   asked; its Account's Owners and Admins only when it has no other Manager of its own (a
 *   platform's Owner isn't emailed every Workspace's requests).
 * - "Your change to <email> is live": the Member who asked, when someone else approves it.
 * - "<Name> declined your change to <email>": the Member who asked, when someone else declines
 *   it, with the note they wrote.
 * - "<Account> updated <email>": the Managers of each Workspace with its own version, other than
 *   the Account's Owners and Admins, who made the update.
 * - "You've used 80% of this month's emails": the Account's Owners.
 */
import { templateKeyInWords, type PublishSelection } from "@livery/contract";
import { and, eq } from "drizzle-orm";
import type { Auth, Person } from "./auth/better-auth.ts";
import { findMember } from "./auth/middleware.ts";
import { withWorkspace, type Database } from "./db/client.ts";
import { accounts, publishRequests, templates, workspaces } from "./db/schema.ts";
import type { Notifications } from "./notifications.ts";

/** What a publish request is for: the parts it names, or every draft (`only` null). */
export interface RequestedParts {
  only: PublishSelection | null;
}

interface Place {
  workspace: string;
  account: string;
}

const DATE = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const amount = (n: number) => n.toLocaleString("en-US");

/**
 * A name someone else chose (an assistant's), safe to quote in a sentence: one line, no quotes,
 * at most 60 characters.
 */
function quotable(name: string): string {
  const line = name
    .replaceAll(/[\p{Cc}\p{Cf}"“”]+/gu, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
}

export function createNotificationEvents(deps: {
  db: Database;
  auth: Auth;
  notifier: Notifications;
  /** The editor's origin, which the buttons open. */
  editorUrl: string;
}) {
  const { db, auth, notifier } = deps;
  const page = (path: string) => new URL(path, deps.editorUrl).href;

  async function placeOf(workspaceId: string): Promise<Place> {
    return withWorkspace(db, workspaceId, async (tx) => {
      const [row] = await tx
        .select({ workspace: workspaces.name, account: accounts.name })
        .from(workspaces)
        .innerJoin(accounts, eq(accounts.id, workspaces.accountId))
        .where(eq(workspaces.id, workspaceId));
      return row ?? { workspace: "", account: "" };
    });
  }

  async function emailName(workspaceId: string, key: string): Promise<string> {
    const [row] = await withWorkspace(db, workspaceId, (tx) =>
      tx
        .select({ name: templates.name })
        .from(templates)
        .where(and(eq(templates.workspaceId, workspaceId), eq(templates.key, key))),
    );
    return row?.name ?? templateKeyInWords(key);
  }

  /**
   * What the request is for, as a name ("Booking confirmation", "the Brand", "changes") and the
   * page it's decided on: the email's, the Brand's, the details', or (every draft) Publish
   * requests.
   */
  async function partsOf(workspaceId: string, parts: RequestedParts) {
    const base = `/w/${workspaceId}`;
    const [key] = parts.only?.templates ?? [];
    if (key !== undefined && parts.only?.templates.length === 1) {
      return {
        name: await emailName(workspaceId, key),
        url: page(`${base}/templates/${encodeURIComponent(key)}`),
      };
    }
    if (parts.only?.theme && !parts.only.templates.length) {
      return { name: "the Brand", url: page(`${base}/theme`) };
    }
    if (parts.only?.details && !parts.only.templates.length) {
      return { name: "the workspace's fields", url: page(`${base}/details`) };
    }
    // Every change: decided under Waiting for you, on Emails.
    return { name: null, url: page(base) };
  }

  /** A Manager approved the request of the Member `requesterId`: their change is live. */
  async function changeLive(
    workspaceId: string,
    requesterId: string | null,
    approver: { userId: string },
    parts: RequestedParts,
  ): Promise<void> {
    if (requesterId === null) return;
    const requester = await findMember(db, workspaceId, { memberId: requesterId });
    if (!requester || requester.userId === approver.userId) return;
    const people = await auth.findPeople([requester.userId, approver.userId]);
    const asked = people.find((person) => person.userId === requester.userId);
    const approvedBy = people.find((person) => person.userId === approver.userId);
    if (!asked) return;
    const place = await placeOf(workspaceId);
    const what = await partsOf(workspaceId, parts);
    const by = approvedBy?.name || approvedBy?.email || "A Manager";
    await notifier.notify("change_live", [asked], {
      subject: what.name
        ? `Your change to ${what.name} is live`
        : `Your changes in ${place.workspace} are live`,
      text: `${by} published it in ${place.workspace}. Every email sent from now on uses it.`,
      url: what.url,
      hub: page(`/w/${workspaceId}`),
      for: { workspaceId, role: "member" },
    });
  }

  return quietly({
    /** Someone asked the Workspace's Managers to publish `parts`. */
    async publishRequested(
      workspaceId: string,
      asker: { userId: string; assistant?: string | undefined } | { name: string },
      parts: RequestedParts,
    ): Promise<void> {
      const userId = "userId" in asker ? asker.userId : null;
      const others = (await auth.listManagers(workspaceId)).filter(
        (person) => person.userId !== userId,
      );
      // Its own Managers decide; the Account's Owners and Admins (never its Members) only when
      // there's nobody else to, as for a solo person's Workspace.
      const own = others.filter((person) => person.accountRole === null);
      const managers = own.length > 0 ? own : others;
      if (managers.length === 0) return;
      let name = "name" in asker ? asker.name : "";
      let assistant = "";
      if ("userId" in asker) {
        const [person] = await auth.findPeople([asker.userId]);
        name = person?.name || person?.email || "Someone";
        // An assistant asks as its person, who connected it (docs/adr/0033). Its name is
        // whatever whoever registered it chose, so it's quoted in the text, never the subject.
        const named = asker.assistant ? quotable(asker.assistant) : "";
        if (named) assistant = ` ${name}'s assistant, "${named}", asked for them.`;
      }
      name ||= "Someone";
      const place = await placeOf(workspaceId);
      const what = await partsOf(workspaceId, parts);
      const subject = what.name
        ? `${name} asked you to publish ${what.name}`
        : `${name} asked you to publish changes in ${place.workspace}`;
      await notifier.notify("publish_requested", managers, {
        subject,
        text: `The change is in ${place.workspace}.${assistant} Review it, then publish it or decline it.`,
        url: what.url,
        hub: page(`/w/${workspaceId}`),
        for: { workspaceId, role: "manager" },
      });
    },

    changeLive,

    /**
     * A Manager declined the request of the Member `requesterId`, with `note` when they wrote
     * one (docs/adr/0083): nothing was published, and the Member hears why, and whether their
     * change is still in the drafts or was discarded with the request.
     */
    async requestDeclined(
      workspaceId: string,
      requesterId: string | null,
      decliner: { userId: string },
      declined: RequestedParts & { note: string | null; discarded?: boolean },
    ): Promise<void> {
      if (requesterId === null) return;
      const requester = await findMember(db, workspaceId, { memberId: requesterId });
      if (!requester || requester.userId === decliner.userId) return;
      const people = await auth.findPeople([requester.userId, decliner.userId]);
      const asked = people.find((person) => person.userId === requester.userId);
      const declinedBy = people.find((person) => person.userId === decliner.userId);
      if (!asked) return;
      const place = await placeOf(workspaceId);
      const what = await partsOf(workspaceId, declined);
      const by = declinedBy?.name || declinedBy?.email || "A Manager";
      // The note is the Manager's own words: quoted, on one line.
      const note = declined.note?.replaceAll(/\s+/g, " ").trim();
      const quoted = note ? ` Their note: “${note}”` : "";
      await notifier.notify("request_declined", [asked], {
        subject: what.name
          ? `${by} declined your change to ${what.name}`
          : `${by} declined your changes in ${place.workspace}`,
        // A discarded change (`discardChanges`) is gone: the email says what happened.
        text: declined.discarded
          ? `Nothing was published in ${place.workspace}, and your change was discarded: the email is back to how it was before it.${quoted} To try again, make the change again and ask.`
          : `Nothing was published in ${place.workspace}, and your change is still there as you left it.${quoted} Change it, then ask again.`,
        url: what.url,
        hub: page(`/w/${workspaceId}`),
        for: { workspaceId, role: "member" },
      });
    },

    /**
     * Version `version` (published by `publisher`) put live what Members' requests asked for,
     * an approval's own among them (moot-requests.ts): each of them hears their change is live.
     */
    async requestsLive(
      workspaceId: string,
      version: number,
      publisher: { userId: string },
    ): Promise<void> {
      const live = await withWorkspace(db, workspaceId, (tx) =>
        tx
          .select({ memberId: publishRequests.memberId, selection: publishRequests.selection })
          .from(publishRequests)
          .where(
            and(
              eq(publishRequests.workspaceId, workspaceId),
              eq(publishRequests.status, "approved"),
              eq(publishRequests.version, version),
            ),
          ),
      );
      for (const { memberId, selection } of live) {
        await changeLive(workspaceId, memberId, publisher, { only: selection });
      }
    },

    /**
     * The Account published a new revision of a common Template that each of `copies` has its
     * own version of: their Managers hear of it, the Account's Owners and Admins don't.
     */
    async commonUpdated(copies: readonly { workspaceId: string; key: string }[]): Promise<void> {
      for (const { workspaceId, key } of copies) {
        const managers = (await auth.listManagers(workspaceId)).filter(
          (person) => person.accountRole === null,
        );
        if (managers.length === 0) continue;
        const place = await placeOf(workspaceId);
        const name = await emailName(workspaceId, key);
        await notifier.notify("common_updated", managers, {
          subject: `${place.account} updated ${name}`,
          text: `${place.workspace} has its own version of this email, so it stays as it is. Compare the two, then use theirs or keep yours.`,
          url: page(`/w/${workspaceId}/templates/${encodeURIComponent(key)}`),
          hub: page(`/w/${workspaceId}`),
          for: { workspaceId, role: "manager" },
        });
      }
    },

    /** The Account just reached 80% of this month's allowance (docs/adr/0054): its Owners. */
    async planUsage(near: {
      accountId: string;
      name: string;
      sent: number;
      allowance: number;
      resetsAt: Date;
    }): Promise<void> {
      const owners: Person[] = (await auth.listAccountOwners(near.accountId)).map((person) => ({
        userId: person.userId,
        email: person.email,
        name: "",
      }));
      const plan = page(`/a/${near.accountId}/plan`);
      await notifier.notify("plan_usage", owners, {
        subject: "You've used 80% of this month's emails",
        text: `${near.name} has sent ${amount(near.sent)} of the ${amount(near.allowance)} emails its plan includes this month through Livery's built-in sending. Once it reaches ${amount(near.allowance)}, Livery stops sending its emails until ${DATE.format(near.resetsAt)} (UTC), when the count starts over. Emails through your own email provider aren't affected.`,
        url: plan,
        hub: plan,
        for: { accountId: near.accountId, role: "owner" },
      });
    },
  });
}

/**
 * Each event logs what goes wrong rather than throw it: what happened still happened, and the
 * editor shows it either way.
 */
function quietly<T extends Record<string, (...args: never[]) => Promise<void>>>(events: T): T {
  return Object.fromEntries(
    Object.entries(events).map(([name, event]) => [
      name,
      async (...args: never[]) => {
        try {
          await event(...args);
        } catch (error) {
          console.error(error);
        }
      },
    ]),
  ) as T;
}

export type NotificationEvents = ReturnType<typeof createNotificationEvents>;
