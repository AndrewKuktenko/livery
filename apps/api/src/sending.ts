/**
 * Livery sends (docs/adr/0051) and keeps a Sent log (docs/adr/0052).
 *
 * `POST /v1/send` renders an email's published Version with the SDK's own renderer
 * (`@livery/render`, from the stored bundle) and delivers it through the Workspace's Sending
 * method: its own choice, else its Account's.
 *
 * - `builtin`: Livery's own sender (SES once built-in sending is switched on; the in-memory outbox
 *   in development), from `<workspace slug>@<built-in domain>` until the Workspace's own Sending
 *   domain is verified, then from its chosen address, with the Theme's sender name, and replies
 *   to the Theme's reply-to or sender address. The daily cap and the pause on bounces are
 *   `builtin-sending.ts`'s (docs/adr/0059).
 * - `provider`: the Workspace's Provider connection, else its Account's, through its
 *   `@liverymail/send-*` adapter, from the Theme's sender.
 * - `app`: the app sends; this answers 409 `sending_off`, and the app renders instead.
 *
 * A test key never delivers: its email is rendered and kept, HTML included, in the Test inbox.
 * Every send that reaches a published email is one row of the Sent log, sent, failed or refused.
 */
import { randomUUID } from "node:crypto";
import { captureException } from "@sentry/node";
import type {
  AccountSending,
  Provider,
  ProviderConnection,
  ProviderConnectionInput,
  ProviderConnectionSettings,
  SendingMethod,
  SendRequest,
  SendResult,
  SendsFrom,
  SentEmail,
  SentEmailWithHtml,
  WorkspaceSending,
} from "@livery/contract";
import { ProviderConnectionInput as InputSchema } from "@livery/contract";
import type { Bundle } from "@livery/contract/bundle-types";
import { loadBundle, renderEmail, type LoadedBundle, type RenderedEmail } from "@livery/render";
import type { SendAdapter } from "liverymail";
import { and, desc, eq, gte, isNull, lt } from "drizzle-orm";
import { withAccount, withWorkspace, type Database, type WorkspaceTx } from "./db/client.ts";
import {
  accounts,
  providerConnections,
  sentEmails,
  themeOverrides,
  workspaceSettings,
  workspaces,
} from "./db/schema.ts";
import {
  createBuiltinSending,
  type BuiltinSendingSettings,
  type BuiltinTicket,
  type OwnerMail,
} from "./builtin-sending.ts";
import { MailError, type MailSender } from "./mail/mail.ts";
import type { SendingIdentities } from "./mail/ses-identities.ts";
import { SendingError } from "./sending-error.ts";
import {
  mainSecret,
  providerAdapter,
  ProviderError,
  type ProviderDeps,
  type ProviderSecrets,
} from "./providers.ts";
import { latestVersion } from "./publish.ts";
import type { Secrets } from "./secrets.ts";
import type { BundleStore } from "./storage/bundle-store.ts";

export interface SendingSettings {
  /** Built-in sending: Livery's SES in production once switched on, a memory outbox elsewhere. */
  builtin: MailSender;
  /** Built-in sending switched off (no LIVERY_BUILTIN_SENDING): `builtin` refuses every send. */
  builtinOff?: boolean;
  /** Built-in sending's domain: each Workspace sends as `<slug>@<this>` until it verifies its own. */
  builtinDomain: string;
  /** Livery's SES identities, for Workspaces' own domains (docs/adr/0059); none turns them off. */
  identities?: SendingIdentities;
  /** The SNS topic built-in sending's bounces and complaints arrive on (`POST /webhooks/ses`). */
  notifications?: BuiltinSendingSettings["notifications"];
  /** Seals Provider connections' secrets. Without it, connections are refused (503). */
  secrets?: Secrets;
  providers?: ProviderDeps;
  /** The Sent log's clock (`created_at`). Defaults to the system's. */
  now?: () => Date;
}

/** How long the Sent log shows an email, and keeps its recipient (docs/adr/0052). */
export const SENT_LOG_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export { SendingError };

/**
 * Who asked for a send: a send key, live or test (`POST /v1/send`), or a signed-in person
 * sending from the editor (`keyId` null, always live).
 */
export interface SendCaller {
  workspaceId: string;
  keyId: string | null;
  mode: "live" | "test";
}

type ConnectionRow = typeof providerConnections.$inferSelect;
type Scope = { accountId: string; workspaceId: string | null };

const SECRET_FIELDS: readonly string[] = ["password", "apiKey", "accessKeyId", "secretAccessKey"];

/** A connection as the API shows it: never its secrets, only their last 4 characters. */
function toConnection(row: ConnectionRow | undefined): ProviderConnection | null {
  if (!row) return null;
  return {
    provider: row.provider,
    scope: row.workspaceId === null ? "account" : "workspace",
    settings: row.settings,
    secretEnding: row.secretEnding,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function createSending(
  db: Database,
  bundles: BundleStore,
  settings: SendingSettings,
  ownerMail: OwnerMail,
) {
  const now = settings.now ?? (() => new Date());
  const builtinSending = settings.builtinOff ? ("off" as const) : ("on" as const);
  const loaded = new Map<string, LoadedBundle>();
  const builtin = createBuiltinSending(
    db,
    {
      builtinDomain: settings.builtinDomain,
      identities: settings.identities,
      notifications: settings.notifications,
      now,
    },
    ownerMail,
  );

  function secrets(): Secrets {
    if (!settings.secrets) {
      throw new SendingError(
        503,
        "secrets_unavailable",
        "This Livery has no key to encrypt provider secrets with (LIVERY_SECRETS_KEY), so it can't store or use a provider connection",
      );
    }
    return settings.secrets;
  }

  /** The bundle a Version was published as, loaded once per process. */
  async function bundleOf(workspaceId: string, sha256: string): Promise<LoadedBundle> {
    const cacheKey = `${workspaceId}/${sha256}`;
    const cached = loaded.get(cacheKey);
    if (cached) return cached;
    const body = await bundles.get(workspaceId, sha256);
    if (body === undefined) throw new Error(`Bundle ${sha256} of ${workspaceId} is missing`);
    const bundle = loadBundle(JSON.parse(body) as Bundle);
    // A small cache: the Versions sent from most recently.
    if (loaded.size >= 100) loaded.delete(loaded.keys().next().value!);
    loaded.set(cacheKey, bundle);
    return bundle;
  }

  /** Everything a send in `workspaceId` needs to know, read in one transaction. */
  async function context(workspaceId: string) {
    return withWorkspace(db, workspaceId, async (tx) => {
      const [workspace] = await tx
        .select({
          slug: workspaces.slug,
          name: workspaces.name,
          accountId: workspaces.accountId,
          accountName: accounts.name,
          accountMethod: accounts.sendingMethod,
        })
        .from(workspaces)
        .innerJoin(accounts, eq(accounts.id, workspaces.accountId))
        .where(eq(workspaces.id, workspaceId));
      if (!workspace) throw new Error(`No Workspace ${workspaceId}`);
      const [own] = await tx
        .select({ method: workspaceSettings.sendingMethod })
        .from(workspaceSettings)
        .where(eq(workspaceSettings.workspaceId, workspaceId));
      // Both are visible here: the Workspace's own, and its Account's (workspace_id null).
      const connections = await tx.select().from(providerConnections);
      return {
        ...workspace,
        override: own?.method ?? null,
        method: own?.method ?? workspace.accountMethod,
        connection: connections.find((row) => row.workspaceId === workspaceId),
        accountConnection: connections.find((row) => row.workspaceId === null),
        latest: await latestVersion(tx, workspaceId),
      };
    });
  }

  /** Writes the connection of `scope`, keeping stored secrets the input leaves out. */
  async function writeConnection(tx: WorkspaceTx, scope: Scope, input: ProviderConnectionInput) {
    const box = secrets();
    const parsed = InputSchema.parse(input);
    const [existing] = await tx
      .select()
      .from(providerConnections)
      .where(
        scope.workspaceId === null
          ? and(
              eq(providerConnections.accountId, scope.accountId),
              isNull(providerConnections.workspaceId),
            )
          : eq(providerConnections.workspaceId, scope.workspaceId),
      );
    const id = existing?.id ?? randomUUID();
    const kept: ProviderSecrets =
      existing && existing.provider === parsed.provider ? keptSecrets(box, existing) : {};
    const given = Object.fromEntries(
      SECRET_FIELDS.flatMap((field) => {
        const value = (parsed as Record<string, unknown>)[field];
        return typeof value === "string" ? [[field, value]] : [];
      }),
    ) as ProviderSecrets;
    const stored = { ...kept, ...given };
    const secret = mainSecret(parsed.provider, stored);
    if (!secret || (parsed.provider === "ses" && !stored.accessKeyId)) {
      throw new SendingError(
        400,
        "secret_required",
        parsed.provider === "ses"
          ? "Give the access key ID and secret access key"
          : parsed.provider === "smtp"
            ? "Give the SMTP password"
            : "Give the API key",
      );
    }
    const values = {
      provider: parsed.provider,
      settings: publicSettings(parsed),
      secrets: box.seal(JSON.stringify(stored), id),
      secretEnding: secret.slice(-4),
    };
    if (existing) {
      await tx.update(providerConnections).set(values).where(eq(providerConnections.id, id));
    } else {
      await tx.insert(providerConnections).values({ id, ...scope, ...values });
    }
  }

  /** The adapter of a stored connection, its secrets opened just for this. */
  async function adapterOf(row: ConnectionRow): Promise<SendAdapter> {
    let opened: ProviderSecrets;
    try {
      opened = JSON.parse(secrets().open(row.secrets, row.id)) as ProviderSecrets;
    } catch (error) {
      if (error instanceof SendingError) throw error;
      throw new SendingError(
        503,
        "secrets_unavailable",
        "This connection's secret was sealed with a key this Livery no longer has: enter it again",
      );
    }
    return providerAdapter(settingsOf(row), opened, settings.providers ?? {});
  }

  async function workspaceSending(workspaceId: string): Promise<WorkspaceSending> {
    const found = await context(workspaceId);
    return {
      method: found.method,
      override: found.override,
      accountMethod: found.accountMethod,
      accountName: found.accountName,
      connection: toConnection(found.connection),
      accountConnection: toConnection(found.accountConnection),
      builtinSending,
    };
  }

  /** Who the Workspace's emails come from, beside the Brand's sender fields. */
  async function sendsFrom(workspaceId: string): Promise<SendsFrom> {
    const found = await context(workspaceId);
    if (found.method !== "builtin") {
      return {
        method: found.method,
        builtinSending,
        address: null,
        ownDomain: false,
        defaultName: null,
      };
    }
    const status = await builtin.status(workspaceId);
    return {
      method: "builtin",
      builtinSending,
      address: status.sendsFrom,
      ownDomain: status.sendsFrom !== status.liveryAddress,
      defaultName: found.name,
    };
  }

  async function accountOf(workspaceId: string): Promise<string> {
    return (await context(workspaceId)).accountId;
  }

  async function accountSending(accountId: string): Promise<AccountSending> {
    return withAccount(db, accountId, async (tx) => {
      const [account] = await tx
        .select({ method: accounts.sendingMethod })
        .from(accounts)
        .where(eq(accounts.id, accountId));
      const [own] = await tx
        .select()
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.accountId, accountId),
            isNull(providerConnections.workspaceId),
          ),
        );
      return {
        method: account?.method ?? "builtin",
        connection: toConnection(own),
        builtinSending,
      };
    });
  }

  /** Records one Sent log row and returns its ID. */
  async function log(
    workspaceId: string,
    row: Omit<typeof sentEmails.$inferInsert, "workspaceId" | "createdAt">,
  ): Promise<string> {
    const [inserted] = await withWorkspace(db, workspaceId, (tx) =>
      tx
        .insert(sentEmails)
        .values({ ...row, workspaceId, createdAt: now() })
        .returning({ id: sentEmails.id }),
    );
    return inserted!.id;
  }

  /**
   * Records an email that was delivered. It went out, so failing to record it isn't the send's
   * failure: that's reported, and the send still answers sent (with the ID its row would have),
   * so no one retries it into a second email.
   */
  async function logDelivered(
    workspaceId: string,
    row: Omit<typeof sentEmails.$inferInsert, "workspaceId" | "createdAt" | "id">,
  ): Promise<string> {
    const id = randomUUID();
    try {
      return await log(workspaceId, { ...row, id });
    } catch (error) {
      console.error(error);
      captureException(error);
      return id;
    }
  }

  return {
    workspaceSending,
    sendsFrom,
    accountOf,

    async setWorkspaceMethod(workspaceId: string, method: SendingMethod | null) {
      await withWorkspace(db, workspaceId, (tx) =>
        tx
          .insert(workspaceSettings)
          .values({ workspaceId, sendingMethod: method })
          .onConflictDoUpdate({
            target: workspaceSettings.workspaceId,
            set: { sendingMethod: method },
          }),
      );
      return workspaceSending(workspaceId);
    },

    async setWorkspaceConnection(workspaceId: string, input: ProviderConnectionInput) {
      const accountId = await accountOf(workspaceId);
      await withWorkspace(db, workspaceId, (tx) =>
        writeConnection(tx, { accountId, workspaceId }, input),
      );
      return workspaceSending(workspaceId);
    },

    async removeWorkspaceConnection(workspaceId: string) {
      await withWorkspace(db, workspaceId, (tx) =>
        tx.delete(providerConnections).where(eq(providerConnections.workspaceId, workspaceId)),
      );
      return workspaceSending(workspaceId);
    },

    accountSending,

    async setAccountMethod(accountId: string, method: SendingMethod) {
      await withAccount(db, accountId, (tx) =>
        tx.update(accounts).set({ sendingMethod: method }).where(eq(accounts.id, accountId)),
      );
      return accountSending(accountId);
    },

    async setAccountConnection(accountId: string, input: ProviderConnectionInput) {
      await withAccount(db, accountId, (tx) =>
        writeConnection(tx, { accountId, workspaceId: null }, input),
      );
      return accountSending(accountId);
    },

    async removeAccountConnection(accountId: string) {
      await withAccount(db, accountId, (tx) =>
        tx
          .delete(providerConnections)
          .where(
            and(
              eq(providerConnections.accountId, accountId),
              isNull(providerConnections.workspaceId),
            ),
          ),
      );
      return accountSending(accountId);
    },

    /**
     * "Test connection": a short email through the connection a Workspace would use (its own,
     * else its Account's), or the Account's own, to the signed-in person's own address. From
     * `from`, else the Workspace's sender address.
     */
    async testConnection(
      scope: { workspaceId: string } | { accountId: string },
      to: string,
      from: string | undefined,
    ): Promise<{ to: string; messageId: string | null }> {
      let row: ConnectionRow | undefined;
      let sender = from;
      if ("workspaceId" in scope) {
        const found = await context(scope.workspaceId);
        row = found.connection ?? found.accountConnection;
        sender ??= await draftSenderAddress(db, scope.workspaceId);
      } else {
        row = await withAccount(db, scope.accountId, async (tx) => {
          const [own] = await tx
            .select()
            .from(providerConnections)
            .where(
              and(
                eq(providerConnections.accountId, scope.accountId),
                isNull(providerConnections.workspaceId),
              ),
            );
          return own;
        });
      }
      if (!row) throw new SendingError(409, "no_provider_connection", "Connect a provider first");
      if (!sender) {
        throw new SendingError(
          422,
          "no_sender_address",
          "Set the sender address first: the provider sends only from an address it knows",
        );
      }
      try {
        const adapter = await adapterOf(row);
        const receipt = await adapter.deliver({
          from: { name: "Livery", address: sender },
          to: [to],
          subject: "Your email provider is connected",
          text: `This test came through ${PROVIDER_NAMES[row.provider]}. Your emails will go out the same way.`,
          html: `<p>This test came through ${PROVIDER_NAMES[row.provider]}. Your emails will go out the same way.</p>`,
        });
        return { to, messageId: receipt.id ?? null };
      } catch (error) {
        if (error instanceof SendingError) throw error;
        if (error instanceof ProviderError) throw new SendingError(422, error.code, error.message);
        throw new SendingError(502, "delivery_failed", reasonOf(error));
      }
    },

    /** `POST /v1/send`, for one recipient, synchronously. */
    async send(caller: SendCaller, request: SendRequest): Promise<SendResult> {
      const { workspaceId } = caller;
      const found = await context(workspaceId);
      if (found.method === "app") {
        throw new SendingError(
          409,
          "sending_off",
          "This Workspace sends from its own app: render the email (the SDK or POST /v1/render) and send it there",
        );
      }
      if (!found.latest) {
        throw new SendingError(404, "not_published", "Nothing has been published yet");
      }
      const bundle = await bundleOf(workspaceId, found.latest.bundleSha256);
      if (!bundle.default.locales(request.email)) {
        throw new SendingError(
          404,
          "unknown_email",
          `There's no email "${request.email}" in published Version ${bundle.version}`,
        );
      }
      const base = {
        templateKey: request.email,
        recipient: request.to,
        test: caller.mode === "test",
        keyId: caller.keyId,
      };

      let email: RenderedEmail;
      try {
        email = await renderEmail(bundle, {
          template: request.email,
          data: request.data ?? {},
          locale: request.locale,
        });
      } catch (error) {
        const sentId = await log(workspaceId, {
          ...base,
          version: bundle.version,
          status: "failed",
          errorCode: "render_failed",
          errorMessage: reasonOf(error),
        });
        throw new SendingError(422, "render_failed", reasonOf(error), sentId);
      }
      const rendered = { ...base, version: email.version, subject: email.subject };

      // A test key's email never leaves Livery: it's kept for the Test inbox.
      if (caller.mode === "test") {
        const sentId = await log(workspaceId, { ...rendered, status: "sent", html: email.html });
        return { sentId, status: "sent", test: true, version: email.version, messageId: null };
      }

      if (found.method === "builtin") {
        // Paused, or at today's cap from Livery's address: refused, and logged as such.
        let ticket: BuiltinTicket;
        try {
          ticket = await builtin.reserve(workspaceId);
        } catch (error) {
          if (!(error instanceof SendingError)) throw error;
          const sentId = await log(workspaceId, {
            ...rendered,
            status: "refused",
            method: "builtin",
            errorCode: error.code,
            errorMessage: error.message,
          });
          throw new SendingError(error.status, error.code, error.message, sentId);
        }
        let messageId: string;
        try {
          ({ messageId } = await settings.builtin.send({
            // The Brand's sender name, with or without a sender address; else the Workspace's.
            from: formatAddress(
              email.from?.name ?? (bundle.default.theme["senderName"] || found.name),
              ticket.address,
            ),
            ...((email.replyTo ?? email.from) && {
              replyTo: (email.replyTo ?? email.from)!.address,
            }),
            to: request.to,
            subject: email.subject,
            html: email.html,
            text: email.text,
            // SES notifications carry these back: the webhook counts a bounce against the
            // Workspace's Account by them.
            tags: { kind: "send", workspace: workspaceId },
          }));
        } catch (error) {
          // It never reached SES (or broke before it said so): it doesn't count toward the cap
          // or the rates.
          await ticket.release();
          // Either way it's Livery's own sending that couldn't, not a provider of the customer's:
          // what SES said (which names Livery's AWS account) goes to the operator, not to them.
          const off = error instanceof MailError && error.code === "not_configured";
          if (!off) {
            console.error(error);
            captureException(error);
          }
          const reason = off
            ? "Livery's built-in sending isn't switched on yet"
            : "Livery couldn't send this email: its own sending has a fault. Try again later, or connect your own email provider.";
          const sentId = await log(workspaceId, {
            ...rendered,
            status: "failed",
            method: "builtin",
            errorCode: "sending_unavailable",
            errorMessage: reason,
          });
          throw new SendingError(503, "sending_unavailable", reason, sentId);
        }
        const sentId = await logDelivered(workspaceId, {
          ...rendered,
          status: "sent",
          method: "builtin",
          messageId,
        });
        return { sentId, status: "sent", test: false, version: email.version, messageId };
      }

      const row = found.connection ?? found.accountConnection;
      const refuse = async (status: 409 | 422 | 503, code: string, reason: string) => {
        const sentId = await log(workspaceId, {
          ...rendered,
          status: "refused",
          method: "provider",
          provider: row?.provider ?? null,
          errorCode: code,
          errorMessage: reason,
        });
        return new SendingError(status, code, reason, sentId);
      };
      if (!row) {
        throw await refuse(
          409,
          "no_provider_connection",
          "This Workspace sends through its own provider, and none is connected",
        );
      }
      if (!email.from) {
        throw await refuse(
          422,
          "no_sender_address",
          "Set the sender address and publish: the provider sends only from an address it knows",
        );
      }
      let adapter: SendAdapter;
      try {
        adapter = await adapterOf(row);
      } catch (error) {
        if (error instanceof SendingError) throw await refuse(503, error.code, error.message);
        if (error instanceof ProviderError) throw await refuse(422, error.code, error.message);
        throw error;
      }
      let messageId: string | null;
      try {
        const receipt = await adapter.deliver({
          from: email.from,
          ...(email.replyTo && { replyTo: email.replyTo }),
          to: [request.to],
          subject: email.subject,
          html: email.html,
          ...(email.text && { text: email.text }),
        });
        messageId = receipt.id ?? null;
      } catch (error) {
        const reason = reasonOf(error);
        const sentId = await log(workspaceId, {
          ...rendered,
          status: "failed",
          method: "provider",
          provider: row.provider,
          errorCode: "delivery_failed",
          errorMessage: reason,
        });
        throw new SendingError(502, "delivery_failed", reason, sentId);
      }
      const sentId = await logDelivered(workspaceId, {
        ...rendered,
        status: "sent",
        method: "provider",
        provider: row.provider,
        messageId,
      });
      return { sentId, status: "sent", test: false, version: email.version, messageId };
    },

    /** The Sent log (or, with `test`, the Test inbox) of the last 30 days, newest first. */
    async listSent(
      workspaceId: string,
      query: { test: boolean; before?: string; limit: number },
    ): Promise<{ emails: SentEmail[]; before: string | null }> {
      const since = new Date(now().getTime() - SENT_LOG_DAYS * DAY_MS);
      const rows = await withWorkspace(db, workspaceId, (tx) =>
        tx
          .select()
          .from(sentEmails)
          .where(
            and(
              eq(sentEmails.workspaceId, workspaceId),
              eq(sentEmails.test, query.test),
              gte(sentEmails.createdAt, since),
              query.before ? lt(sentEmails.createdAt, new Date(query.before)) : undefined,
            ),
          )
          .orderBy(desc(sentEmails.createdAt), desc(sentEmails.id))
          .limit(query.limit),
      );
      const last = rows.at(-1);
      return {
        emails: rows.map(toSentEmail),
        before: rows.length === query.limit && last ? last.createdAt.toISOString() : null,
      };
    },

    async getSent(workspaceId: string, sentId: string): Promise<SentEmailWithHtml | undefined> {
      const [row] = await withWorkspace(db, workspaceId, (tx) =>
        tx
          .select()
          .from(sentEmails)
          .where(and(eq(sentEmails.workspaceId, workspaceId), eq(sentEmails.id, sentId))),
      );
      return row && { ...toSentEmail(row), html: row.test ? row.html : null };
    },

    /** Built-in sending's own domain, daily cap and pause (docs/adr/0059). */
    builtin,
  };
}

export type Sending = ReturnType<typeof createSending>;

const PROVIDER_NAMES: Record<Provider, string> = {
  smtp: "your SMTP server",
  mailgun: "Mailgun",
  ses: "Amazon SES",
  resend: "Resend",
  sendgrid: "SendGrid",
};

function toSentEmail(row: typeof sentEmails.$inferSelect): SentEmail {
  return {
    sentId: row.id,
    email: row.templateKey,
    to: row.recipient,
    subject: row.subject,
    status: row.status,
    code: row.errorCode,
    reason: row.errorMessage,
    test: row.test,
    testSend: row.testSend,
    method: row.method,
    provider: row.provider,
    version: row.version,
    messageId: row.messageId,
    sentAt: row.createdAt.toISOString(),
    hasHtml: row.test && row.html !== null,
  };
}

/**
 * A stored connection's secrets, for the fields an edit leaves out. None when they were sealed
 * with a key this Livery no longer has: entering them again replaces them.
 */
function keptSecrets(box: Secrets, row: ConnectionRow): ProviderSecrets {
  try {
    return JSON.parse(box.open(row.secrets, row.id)) as ProviderSecrets;
  } catch {
    return {};
  }
}

/** What isn't secret about a connection: everything but the secret fields. */
function publicSettings(parsed: ProviderConnectionSettings): Record<string, string | number> {
  const entries: [string, string | number][] = Object.entries(parsed);
  return Object.fromEntries(
    entries.filter(
      ([field, value]) =>
        field !== "provider" && !SECRET_FIELDS.includes(field) && value !== undefined,
    ),
  );
}

/** A stored connection's settings as the adapter takes them. */
function settingsOf(row: ConnectionRow): ProviderConnectionSettings {
  return { ...row.settings, provider: row.provider } as ProviderConnectionSettings;
}

/** `"Name" <address>`, the name quoted and folded so it can't add a header. */
function formatAddress(name: string, address: string): string {
  const quoted = name.replaceAll(/[\r\n]+/g, " ").replaceAll(/["\\]/g, (char) => `\\${char}`);
  return `"${quoted}" <${address}>`;
}

/** An error's message, cut short: it goes into the Sent log and the response. */
function reasonOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

/** The Workspace's own sender address draft, for "Test connection". */
async function draftSenderAddress(db: Database, workspaceId: string): Promise<string | undefined> {
  const [row] = await withWorkspace(db, workspaceId, (tx) =>
    tx
      .select({ value: themeOverrides.value })
      .from(themeOverrides)
      .where(
        and(eq(themeOverrides.workspaceId, workspaceId), eq(themeOverrides.field, "senderAddress")),
      ),
  );
  return row?.value || undefined;
}
