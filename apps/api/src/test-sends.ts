/**
 * Test sends and the test addresses they go to. The rules that keep this from being a spam
 * relay live here:
 *
 * - a test send goes to exactly one address, one of the sending member's own: their sign-in email
 *   once it's proven (docs/adr/0057, 0071, 0086), or a test address once it
 *   confirmed a link emailed to it;
 * - confirmation emails and test sends are rate-limited per member and per Workspace, counted
 *   in `test_mail_log` with a lock per Workspace, so parallel requests can't overshoot;
 * - the subject is marked as a test.
 */
import { createHash, randomBytes } from "node:crypto";
import { isUuid, type PreviewRequest, type TestAddress, type VersionCheck } from "@livery/contract";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import type { Mailer } from "./auth/better-auth.ts";
import { withWorkspace, type Database, type WorkspaceTx } from "./db/client.ts";
import { sentEmails, testAddresses, testMailLog, workspaces } from "./db/schema.ts";
import { addressOf, formatAddress, MailError, type MailSender } from "./mail/mail.ts";
import { PreviewError, renderDraft } from "./preview.ts";
import type { ImageHost } from "./storage/image-store.ts";

export interface TestSendLimits {
  /** Test sends one member may make in any hour. */
  sendsPerMemberPerHour: number;
  /** Test sends a whole Workspace may make in any hour. */
  sendsPerWorkspacePerHour: number;
  /** Confirmation emails one member may cause in any hour. */
  confirmationsPerMemberPerHour: number;
  /** Confirmation emails a whole Workspace may cause in any hour. */
  confirmationsPerWorkspacePerHour: number;
  /** Test addresses one member may hold, confirmed or not. */
  addressesPerMember: number;
}

export const DEFAULT_TEST_SEND_LIMITS: TestSendLimits = {
  sendsPerMemberPerHour: 10,
  sendsPerWorkspacePerHour: 50,
  confirmationsPerMemberPerHour: 5,
  confirmationsPerWorkspacePerHour: 20,
  addressesPerMember: 10,
};

export interface TestSendSettings {
  /** Where test sends go: Livery's SES in production, a memory outbox in tests and development. */
  sender: MailSender;
  /** The From of every test send, on a liverymail.com subdomain. */
  from: string;
  limits?: Partial<TestSendLimits>;
}

/** How long a confirmation link works. */
const CONFIRMATION_TTL_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** The member asking, as the auth middleware resolved them. */
export interface Sender {
  workspaceId: string;
  memberId: string;
  keyId: string | undefined;
}

/** Why a request was refused. The routes turn it into the error body. */
export class TestSendError extends Error {
  readonly status: 403 | 404 | 422 | 429 | 502;
  readonly code: string;
  readonly retryAfter: number | undefined;
  constructor(status: TestSendError["status"], code: string, message: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const normalize = (email: string) => email.trim().toLowerCase();

type AddressRow = typeof testAddresses.$inferSelect;

function toTestAddress(row: AddressRow): TestAddress {
  return {
    addressId: row.id,
    email: row.email,
    verified: row.verifiedAt !== null,
    createdAt: row.createdAt.toISOString(),
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
  };
}

/**
 * Takes one slot of `kind` for the member, or refuses with how long until one frees up. Runs
 * under a per-Workspace lock so that parallel requests count each other.
 */
async function reserve(
  tx: WorkspaceTx,
  sender: Sender,
  entry: { kind: "test_send" | "confirmation"; recipient: string; templateKey?: string },
  perMember: number,
  perWorkspace: number,
): Promise<string> {
  const now = new Date();
  const since = new Date(now.getTime() - HOUR_MS);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${sender.workspaceId}, 0))`);
  const recent = await tx
    .select({ memberId: testMailLog.memberId, sentAt: testMailLog.sentAt })
    .from(testMailLog)
    .where(
      and(
        eq(testMailLog.workspaceId, sender.workspaceId),
        eq(testMailLog.kind, entry.kind),
        gt(testMailLog.sentAt, since),
      ),
    )
    .orderBy(asc(testMailLog.sentAt));
  const mine = recent.filter((row) => row.memberId === sender.memberId);
  const full = (rows: typeof recent, limit: number) =>
    rows.length >= limit ? rows[rows.length - limit]! : undefined;
  const blocking = [full(mine, perMember), full(recent, perWorkspace)]
    .filter((row) => row !== undefined)
    .map((row) => row.sentAt.getTime() + HOUR_MS);
  if (blocking.length > 0) {
    const retryAfter = Math.max(1, Math.ceil((Math.max(...blocking) - now.getTime()) / 1000));
    const what = entry.kind === "test_send" ? "test sends" : "confirmation emails";
    const who = full(mine, perMember) ? "you" : "this Workspace";
    throw new TestSendError(
      429,
      "rate_limited",
      `Too many ${what} from ${who} in the last hour. Try again in ${String(retryAfter)} seconds.`,
      retryAfter,
    );
  }
  const [row] = await tx
    .insert(testMailLog)
    .values({
      workspaceId: sender.workspaceId,
      memberId: sender.memberId,
      keyId: sender.keyId ?? null,
      kind: entry.kind,
      recipient: entry.recipient,
      templateKey: entry.templateKey ?? null,
      sentAt: now,
    })
    .returning({ id: testMailLog.id });
  return row!.id;
}

/** A test send that went out. */
export interface SentTest {
  messageId: string;
  to: string;
  subject: string;
  locale: string;
  sentAt: string;
  /** What the publish checks found in the email as sent (docs/adr/0092). */
  checks: VersionCheck[];
}

/** The Workspace's name, so a confirmation says which one it's for. */
async function nameOf(tx: WorkspaceTx, workspaceId: string): Promise<string> {
  const [row] = await tx
    .select({ name: workspaces.name })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  return row?.name ?? "a Livery Workspace";
}

/**
 * A draft no email can be made from, as the refusal says it: one sentence anyone can read (the
 * dashboard shows it), with the checks for a client to list in its own words.
 */
function inPlainWords(error: PreviewError): PreviewError {
  const problems = error.checks.filter((check) => check.level === "error").length;
  const message =
    problems === 0
      ? "This email couldn't be put together with its fields' examples, so no test was sent."
      : `This email has ${String(problems)} ${problems === 1 ? "problem" : "problems"} to fix before a test can be sent.`;
  return new PreviewError(422, error.code, message, error.checks);
}

export function createTestSends(
  db: Database,
  settings: TestSendSettings,
  system: { mailer: Mailer; baseUrl: string; images: ImageHost },
) {
  const limits = { ...DEFAULT_TEST_SEND_LIMITS, ...settings.limits };

  /** Frees a reserved slot whose email was never sent. */
  async function release(workspaceId: string, logId: string): Promise<void> {
    await withWorkspace(db, workspaceId, (tx) =>
      tx.delete(testMailLog).where(eq(testMailLog.id, logId)),
    );
  }

  function confirmationUrl(workspaceId: string, token: string): string {
    const url = new URL("/v1/test-addresses/confirm", system.baseUrl);
    url.searchParams.set("workspace", workspaceId);
    url.searchParams.set("token", token);
    return url.toString();
  }

  return {
    async list(sender: Sender): Promise<TestAddress[]> {
      const rows = await withWorkspace(db, sender.workspaceId, (tx) =>
        tx
          .select()
          .from(testAddresses)
          .where(
            and(
              eq(testAddresses.workspaceId, sender.workspaceId),
              eq(testAddresses.memberId, sender.memberId),
            ),
          )
          .orderBy(asc(testAddresses.createdAt)),
      );
      return rows.map(toTestAddress);
    },

    /**
     * Adds a test address, or gives a pending one a fresh link, and emails the confirmation
     * link. An address that is already confirmed is returned as it is (`created: false`).
     */
    async add(sender: Sender, input: string): Promise<{ address: TestAddress; created: boolean }> {
      const email = normalize(input);
      const token = randomBytes(32).toString("base64url");
      const { workspaceId, memberId } = sender;
      const outcome = await withWorkspace(db, workspaceId, async (tx) => {
        const mine = await tx
          .select()
          .from(testAddresses)
          .where(
            and(eq(testAddresses.workspaceId, workspaceId), eq(testAddresses.memberId, memberId)),
          );
        const existing = mine.find((row) => row.email === email);
        if (existing?.verifiedAt) return { row: existing, logId: undefined };
        if (!existing && mine.length >= limits.addressesPerMember) {
          throw new TestSendError(
            422,
            "too_many_addresses",
            `A member can have at most ${String(limits.addressesPerMember)} test addresses. Remove one first.`,
          );
        }
        const logId = await reserve(
          tx,
          sender,
          { kind: "confirmation", recipient: email },
          limits.confirmationsPerMemberPerHour,
          limits.confirmationsPerWorkspacePerHour,
        );
        const pending = {
          tokenHash: hashToken(token),
          tokenExpiresAt: new Date(Date.now() + CONFIRMATION_TTL_MS),
        };
        const [row] = existing
          ? await tx
              .update(testAddresses)
              .set(pending)
              .where(eq(testAddresses.id, existing.id))
              .returning()
          : await tx
              .insert(testAddresses)
              .values({ workspaceId, memberId, email, createdAt: new Date(), ...pending })
              .returning();
        return { row: row!, logId, workspace: await nameOf(tx, workspaceId) };
      });

      if (outcome.logId === undefined)
        return { address: toTestAddress(outcome.row), created: false };
      try {
        await system.mailer.send({
          to: email,
          // The Workspace by name: one person may confirm the same address in several.
          subject: `Confirm your Livery test address for ${outcome.workspace}`,
          text:
            `A member of the Livery Workspace ${outcome.workspace} asked to receive test emails at ${email}.\n\n` +
            `To allow it, open this link and press Confirm (it works for 24 hours):\n` +
            `${confirmationUrl(workspaceId, token)}\n\n` +
            `If you didn't ask for this, ignore this email: nothing is sent to an address ` +
            `until it is confirmed.`,
        });
      } catch (error) {
        await release(workspaceId, outcome.logId);
        throw new TestSendError(
          502,
          "send_failed",
          `The confirmation email could not be sent: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return { address: toTestAddress(outcome.row), created: true };
    },

    async remove(sender: Sender, addressId: string): Promise<boolean> {
      const removed = await withWorkspace(db, sender.workspaceId, (tx) =>
        tx
          .delete(testAddresses)
          .where(
            and(
              eq(testAddresses.workspaceId, sender.workspaceId),
              eq(testAddresses.memberId, sender.memberId),
              eq(testAddresses.id, addressId),
            ),
          )
          .returning({ id: testAddresses.id }),
      );
      return removed.length > 0;
    },

    /** Confirms the address a link was sent to. Returns it, or undefined for a bad or old link. */
    async confirm(workspaceId: string, token: string): Promise<string | undefined> {
      if (!isUuid(workspaceId) || !TOKEN.test(token)) return undefined;
      const now = new Date();
      const [row] = await withWorkspace(db, workspaceId, (tx) =>
        tx
          .update(testAddresses)
          .set({ verifiedAt: now, tokenHash: null, tokenExpiresAt: null })
          .where(
            and(
              eq(testAddresses.workspaceId, workspaceId),
              eq(testAddresses.tokenHash, hashToken(token)),
              gt(testAddresses.tokenExpiresAt, now),
            ),
          )
          .returning({ email: testAddresses.email }),
      );
      return row?.email;
    },

    /** A Workspace's name, for the pages the confirmation link opens. */
    async workspaceName(workspaceId: string): Promise<string> {
      if (!isUuid(workspaceId)) return "a Livery Workspace";
      return withWorkspace(db, workspaceId, (tx) => nameOf(tx, workspaceId));
    },

    /** Whether `token` is a live link, without using it (the page before Confirm). */
    async pending(workspaceId: string, token: string): Promise<string | undefined> {
      if (!isUuid(workspaceId) || !TOKEN.test(token)) return undefined;
      const [row] = await withWorkspace(db, workspaceId, (tx) =>
        tx
          .select({ email: testAddresses.email })
          .from(testAddresses)
          .where(
            and(
              eq(testAddresses.workspaceId, workspaceId),
              eq(testAddresses.tokenHash, hashToken(token)),
              gt(testAddresses.tokenExpiresAt, new Date()),
            ),
          ),
      );
      return row?.email;
    },

    /**
     * Renders `request` from the current drafts and sends it, marked as a test, to `to`: the
     * member's own sign-in email (`signInEmail`, docs/adr/0057) once it's proven (docs/adr/0071),
     * the proven sign-in email of another person of the Workspace (`isColleague`,
     * docs/adr/0086), any other address only once it's one of their confirmed test addresses.
     */
    async send(
      sender: Sender,
      request: PreviewRequest & { to: string },
      signInEmail: { email: string; verified: boolean } | undefined,
      isColleague: (email: string) => Promise<boolean> = () => Promise.resolve(false),
    ): Promise<SentTest> {
      const to = normalize(request.to);
      const own = signInEmail !== undefined && to === normalize(signInEmail.email);
      if (own && signInEmail.verified) return deliver(sender, to, request);
      if (!own && (await isColleague(to))) return deliver(sender, to, request);
      const { workspaceId, memberId } = sender;
      const [address] = await withWorkspace(db, workspaceId, (tx) =>
        tx
          .select({ verifiedAt: testAddresses.verifiedAt })
          .from(testAddresses)
          .where(
            and(
              eq(testAddresses.workspaceId, workspaceId),
              eq(testAddresses.memberId, memberId),
              eq(testAddresses.email, to),
            ),
          ),
      );
      if (!address?.verifiedAt && own) {
        throw new TestSendError(
          403,
          "email_not_verified",
          `${to} is your sign-in email, but it isn't confirmed yet. To confirm it, open the “Confirm your email” link Livery emailed you when you signed up, in the browser where you’re signed in (Send test in Livery sends it again).`,
        );
      }
      if (!address?.verifiedAt) {
        throw new TestSendError(
          403,
          "address_not_verified",
          `A test can't go to ${to} yet: it isn't your sign-in email, a person of this workspace with a confirmed email, or an address you've confirmed. To add it, a person opens Send test in Livery, chooses “Another address…” and opens the link emailed to it.`,
        );
      }

      return deliver(sender, to, request);
    },

    /**
     * A common email's Send test (docs/adr/0060): `render` makes it as the sender's chosen
     * Workspace of the Account would send it, and it goes, marked as a test, to the sender's own
     * sign-in email once that's proven (docs/adr/0071), counted in that Workspace's hourly limits.
     * It's the Account's draft, not one of the Workspace's emails, so the Workspace's Sent log
     * doesn't show it.
     */
    async sendCommon(
      sender: Sender,
      template: string,
      signInEmail: { email: string; verified: boolean } | undefined,
      render: () => Promise<{ subject: string; html: string; text: string; locale: string }>,
    ): Promise<SentTest> {
      if (!signInEmail?.verified) {
        throw new TestSendError(
          403,
          "email_not_verified",
          `${signInEmail?.email ?? "Your sign-in email"} isn't confirmed yet. To confirm it, open the “Confirm your email” link Livery emailed you when you signed up, in the browser where you’re signed in (Send test in Livery sends it again).`,
        );
      }
      const email = await render();
      const to = normalize(signInEmail.email);
      return transmit(sender, to, template, email, false);
    },
  };

  /**
   * A Send test's row of the Sent log (`test_send`), so Sent shows it beside the Workspace's real
   * sends. It's the drafts', so it has no Version, and Livery's test sender's, so no method.
   */
  async function logInSent(
    workspaceId: string,
    row: { template: string; to: string; subject: string } & (
      { status: "sent"; messageId: string } | { status: "failed"; reason: string }
    ),
  ): Promise<void> {
    await withWorkspace(db, workspaceId, (tx) =>
      tx.insert(sentEmails).values({
        workspaceId,
        templateKey: row.template,
        recipient: row.to,
        subject: row.subject,
        status: row.status,
        test: false,
        testSend: true,
        messageId: row.status === "sent" ? row.messageId : null,
        errorCode: row.status === "failed" ? "send_failed" : null,
        errorMessage: row.status === "failed" ? row.reason.slice(0, 500) : null,
        createdAt: new Date(),
      }),
    );
  }

  async function deliver(sender: Sender, to: string, request: PreviewRequest): Promise<SentTest> {
    const { workspaceId } = sender;
    const { template, locale, data, timeZone } = request;
    // A test is of a draft still being written: it goes out with the problems that only hold a
    // publish back, and reports them (docs/adr/0092).
    const email = await renderDraft(
      { db, images: system.images },
      workspaceId,
      { template, locale, data, timeZone },
      undefined,
      { problemsReturned: true },
    ).catch((error: unknown) => {
      throw error instanceof PreviewError && error.status === 422 ? inPlainWords(error) : error;
    });
    return transmit(sender, to, template, email, true);
  }

  /**
   * Sends a rendered email, marked as a test, counted against the sender's and the Workspace's
   * hourly limits; `inSent` adds it to the Workspace's Sent log.
   */
  async function transmit(
    sender: Sender,
    to: string,
    template: string,
    email: {
      subject: string;
      html: string;
      text: string;
      locale: string;
      senderName?: string;
      checks?: VersionCheck[];
    },
    inSent: boolean,
  ): Promise<SentTest> {
    const { workspaceId } = sender;
    const subject = `[Test] ${email.subject}`;

    const { logId, workspaceName } = await withWorkspace(db, workspaceId, async (tx) => ({
      logId: await reserve(
        tx,
        sender,
        { kind: "test_send", recipient: to, templateKey: template },
        limits.sendsPerMemberPerHour,
        limits.sendsPerWorkspacePerHour,
      ),
      workspaceName: (
        await tx
          .select({ name: workspaces.name })
          .from(workspaces)
          .where(eq(workspaces.id, workspaceId))
      )[0]?.name,
    }));
    // The name the Send test dialog shows (the Brand's sender name, else the Workspace's), from
    // Livery's test address: a test can't send from the Workspace's own domain.
    const name = email.senderName || workspaceName;
    const from = name ? formatAddress(name, addressOf(settings.from)) : settings.from;
    let messageId: string;
    try {
      ({ messageId } = await settings.sender.send({
        from,
        to,
        subject,
        html: email.html,
        text: email.text,
        tags: { kind: "test_send", workspace: workspaceId },
      }));
    } catch (error) {
      await release(workspaceId, logId);
      if (!(error instanceof MailError)) throw error;
      const reason = `The test email was not sent: ${error.message}`;
      if (inSent) await logInSent(workspaceId, { template, to, subject, status: "failed", reason });
      throw new TestSendError(502, "send_failed", reason);
    }
    const [logged] = await withWorkspace(db, workspaceId, (tx) =>
      tx
        .update(testMailLog)
        .set({ messageId })
        .where(eq(testMailLog.id, logId))
        .returning({ sentAt: testMailLog.sentAt }),
    );
    if (inSent) await logInSent(workspaceId, { template, to, subject, status: "sent", messageId });
    return {
      messageId,
      to,
      subject,
      locale: email.locale,
      sentAt: (logged?.sentAt ?? new Date()).toISOString(),
      checks: email.checks ?? [],
    };
  }
}

export type TestSends = ReturnType<typeof createTestSends>;
