import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";
import { Locale } from "./slot.ts";
import { TemplateKey } from "./template.ts";

/**
 * Sending (docs/adr/0051, 0052). `POST /v1/send` renders an email's published Version and
 * delivers it through the Workspace's Sending method: Livery's built-in sending, the customer's
 * own provider (a Provider connection), or `app`, where the app sends and Livery only renders.
 * The Account sets the method for its Workspaces and a Workspace may override it. Every send is a
 * row of the Workspace's Sent log; a test key's sends never leave Livery and land in the Test
 * inbox (Sent log rows with `test: true`, with their HTML), and recipients are kept 30 days.
 */

/** How a Workspace's emails go out. */
export const SENDING_METHODS = ["builtin", "provider", "app"] as const;
export type SendingMethod = (typeof SENDING_METHODS)[number];

/** The providers a Provider connection can name, each delivered by its `@liverymail/send-*` adapter. */
export const PROVIDERS = ["smtp", "mailgun", "ses", "resend", "sendgrid"] as const;
export type Provider = (typeof PROVIDERS)[number];

/** A Sent log row's status. `queued` is reserved: v3 sends synchronously. */
export const SENT_STATUSES = ["queued", "sent", "failed", "refused"] as const;
export type SentStatus = (typeof SENT_STATUSES)[number];

const SendingMethodSchema = z.enum(SENDING_METHODS).openapi({ example: "builtin" });
const ProviderSchema = z.enum(PROVIDERS).openapi({ example: "resend" });

/** A secret as typed: never echoed back. Leave it out to keep the one already stored. */
const secret = z.string().min(1).max(4096).optional();

/** A host name or IP address, with no scheme, port or path. */
const host = z
  .string()
  .min(1)
  .max(253)
  .regex(/^[A-Za-z0-9.-]+$|^\[?[0-9A-Fa-f:.]+\]?$/, "A host name such as smtp.example.com");

/** An AWS region such as `eu-west-1`. */
const awsRegion = z
  .string()
  .regex(/^[a-z]{2}(-[a-z]+)+-\d$/, "An AWS region such as eu-west-1")
  .openapi({ example: "eu-west-1" });

/**
 * What a Provider connection is set up with. Each provider's secret (the SMTP password, the API
 * key, SES's secret access key) is stored encrypted and never returned; leave it out on a change
 * to keep the stored one.
 */
export const ProviderConnectionInput = z
  .discriminatedUnion("provider", [
    z.strictObject({
      provider: z.literal("smtp"),
      host,
      port: z.number().int().min(1).max(65535).default(587),
      /** `starttls` upgrades a plain connection (port 587); `tls` is TLS from the start (465). */
      security: z.enum(["starttls", "tls"]).default("starttls"),
      username: z.string().max(256).optional(),
      password: secret,
    }),
    z.strictObject({
      provider: z.literal("mailgun"),
      domain: z.string().min(1).max(253),
      region: z.enum(["us", "eu"]).default("us"),
      apiKey: secret,
    }),
    z.strictObject({
      provider: z.literal("ses"),
      region: awsRegion,
      accessKeyId: z.string().min(1).max(128).optional(),
      secretAccessKey: secret,
    }),
    z.strictObject({ provider: z.literal("resend"), apiKey: secret }),
    z.strictObject({
      provider: z.literal("sendgrid"),
      region: z.enum(["global", "eu"]).default("global"),
      apiKey: secret,
    }),
  ])
  .openapi("ProviderConnectionInput");

/** A Provider connection as the API shows it: its settings, and only its secret's last 4. */
export const ProviderConnection = z
  .object({
    provider: ProviderSchema,
    scope: z.enum(["account", "workspace"]),
    /** What isn't secret: host, port, security and username; domain or region. */
    settings: z.record(z.string(), z.union([z.string(), z.number()])),
    /** The last 4 characters of the stored secret, to recognise it. */
    secretEnding: z.string(),
    updatedAt: z.iso.datetime(),
  })
  .openapi("ProviderConnection");

/**
 * Whether this Livery's built-in sending sends at all: `off` until its operator switches it on
 * (`LIVERY_BUILTIN_SENDING`), when a send through it answers 503 `sending_unavailable`.
 */
export const BuiltinSendingState = z.enum(["on", "off"]).openapi("BuiltinSendingState");

/** A Workspace's sending: the method in effect, where it comes from, and its connections. */
export const WorkspaceSending = z
  .object({
    /** The method in effect: the Workspace's own, else its Account's. */
    method: SendingMethodSchema,
    /** The Workspace's own choice; null to follow its Account. */
    override: SendingMethodSchema.nullable(),
    accountMethod: SendingMethodSchema,
    /** The Account the Workspace follows, by name ("Same as …"). */
    accountName: z.string(),
    /** The Workspace's own Provider connection, which wins over the Account's. */
    connection: ProviderConnection.nullable(),
    accountConnection: ProviderConnection.nullable(),
    builtinSending: BuiltinSendingState,
  })
  .openapi("WorkspaceSending");

export const AccountSending = z
  .object({
    method: SendingMethodSchema,
    connection: ProviderConnection.nullable(),
    builtinSending: BuiltinSendingState,
  })
  .openapi("AccountSending");

/**
 * Who a Workspace's emails come from, as far as the Brand's sender fields don't say: built-in
 * sending sends from Livery's address for the Workspace (or its verified Sending domain's), under
 * the Brand's sender name or else the Workspace's; its own provider and its app send from the
 * Brand's sender name and address. Replies go to the Brand's reply-to, else its sender address.
 */
export const SendsFrom = z
  .object({
    method: SendingMethodSchema,
    builtinSending: BuiltinSendingState,
    /**
     * The address built-in sending sends from: Livery's for this Workspace until its own domain
     * is verified, then the one its Manager chose. Null for a provider or the app, which send
     * from the Brand's sender address.
     */
    address: z.email().nullable(),
    /** Whether `address` is on the Workspace's own verified domain. */
    ownDomain: z.boolean(),
    /** The name built-in sending shows when the Brand has no sender name: the Workspace's. */
    defaultName: z.string().nullable(),
  })
  .openapi("SendsFrom");

export const ConnectionTestResult = z
  .object({ to: z.string(), messageId: z.string().nullable() })
  .openapi("ConnectionTestResult");

export const SendRequest = z
  .strictObject({
    /** The email's key, such as `booking.confirmed`. */
    email: z.string().min(1).max(128).openapi({ example: "booking.confirmed" }),
    /** One recipient. */
    to: z.email().max(254).openapi({ example: "ada@example.com" }),
    /** The email's personal details. */
    data: z.record(z.string(), z.unknown()).default({}),
    /** With an Account send key: the Workspace, by ID or slug. */
    workspace: z.string().min(1).max(128).optional(),
    /** The recipient's locale; en-US when absent or without its own text. */
    locale: z.string().min(1).max(35).optional(),
  })
  .openapi("SendRequest");

export const SendResult = z
  .object({
    sentId: z.uuid(),
    status: z.literal("sent"),
    /** A test key's send: it went to the Test inbox, not to the recipient. */
    test: z.boolean(),
    version: z.number().int(),
    /** The provider's ID for the email; null for a test send. */
    messageId: z.string().nullable(),
  })
  .openapi("SendResult");

/** A send that didn't go out, with its Sent log row when it has one. */
export const SendRefused = z
  .object({
    error: z.object({ code: z.string(), message: z.string(), sentId: z.uuid().optional() }),
  })
  .openapi("SendRefused");

export const SentEmail = z
  .object({
    sentId: z.uuid(),
    /** The email's key. */
    email: z.string(),
    /** Null once the 30 days are up. */
    to: z.string().nullable(),
    subject: z.string().nullable(),
    status: z.enum(SENT_STATUSES),
    /** Why it failed or was refused: a code, and a message (null once the 30 days are up). */
    code: z.string().nullable(),
    reason: z.string().nullable(),
    test: z.boolean(),
    /**
     * A Send test from the editor: the drafts, sent to the person's own or confirmed address from
     * Livery's test sender. It's in the Sent log (`test` false), with no Version or method.
     */
    testSend: z.boolean(),
    method: z.enum(["builtin", "provider"]).nullable(),
    provider: ProviderSchema.nullable(),
    version: z.number().int().nullable(),
    messageId: z.string().nullable(),
    sentAt: z.iso.datetime(),
    /** Whether the Test inbox has its HTML (test sends, until the 30 days are up). */
    hasHtml: z.boolean(),
  })
  .openapi("SentEmail");

export const SentEmailWithHtml = SentEmail.extend({ html: z.string().nullable() }).openapi(
  "SentEmailWithHtml",
);

const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});
const jsonBody = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});
const errors = {
  400: json("Invalid input.", ErrorBody),
  401: json("Not signed in, or an unknown key.", ErrorBody),
  403: json("Not allowed for this role or credential.", ErrorBody),
};

export const sendEmail = createRoute({
  method: "post",
  path: "/v1/send",
  summary:
    "Render an email's published Version for one recipient and deliver it through the Workspace's Sending method (send keys; a test key's emails go to the Test inbox)",
  request: { body: jsonBody(SendRequest) },
  responses: {
    200: json("Sent, or with a test key put in the Test inbox.", SendResult),
    400: json("Invalid input, or an Account key that names no Workspace.", ErrorBody),
    401: errors[401],
    403: errors[403],
    404: json("Nothing published yet, or no such email in the published Version.", ErrorBody),
    409: json(
      "`sending_off`: the Workspace sends from its own app (render instead); `no_provider_connection`; `sending_paused`: Livery paused the Account's built-in sending over bounces or complaints.",
      SendRefused,
    ),
    422: json("`render_failed`, or `no_sender_address` for a provider.", SendRefused),
    429: json(
      "`quota_reached`: the Account sent its plan's monthly allowance of built-in sends (docs/adr/0054); `daily_cap_reached`: it sent its plan's emails for today; `unverified_domain_cap_reached`: it sent its 100 for today from Livery's address (verify your own domain to send more).",
      SendRefused,
    ),
    502: json("`delivery_failed`: the provider refused it.", SendRefused),
    503: json("`sending_unavailable`: this way of sending isn't available here.", SendRefused),
  },
});

/** How many people one Send from the editor reaches at most (spec #50). */
export const MAX_RECIPIENTS = 50;

/** One person's email address, as a send takes it; the editor checks pasted addresses with it. */
export const RecipientAddress = z.email().max(254).openapi({ example: "ada@example.com" });

export const RecipientsSendRequest = z
  .strictObject({
    /** 1 to 50 people, each with their own personal details. */
    recipients: z
      .array(
        z.strictObject({
          to: RecipientAddress,
          /** This person's personal details, such as `{ firstName: "Ada" }`. */
          data: z.record(z.string(), z.unknown()).default({}),
        }),
      )
      .min(1, "Add at least one person to send to")
      .max(MAX_RECIPIENTS, `Send to up to ${String(MAX_RECIPIENTS)} people at a time`),
    /**
     * The language everyone here gets it in, such as `fr`; English (en-US) when absent, and for
     * any text that language doesn't have.
     */
    locale: Locale.optional(),
  })
  .openapi("RecipientsSendRequest");

/** One recipient's outcome: sent, or failed or refused with why. */
export const RecipientResult = z
  .object({
    to: z.string(),
    status: z.enum(["sent", "failed", "refused"]),
    /** Its Sent log row; absent only when nothing was logged. */
    sentId: z.uuid().optional(),
    code: z.string().optional(),
    reason: z.string().optional(),
  })
  .openapi("RecipientResult");

export const sendToRecipients = createRoute({
  method: "post",
  path: "/v1/templates/{key}/send",
  summary:
    "Send an email's published Version to 1–50 people, each with their own details, through the Workspace's Sending method (signed-in Managers and Editors)",
  request: {
    params: z.object({ key: TemplateKey }),
    body: jsonBody(RecipientsSendRequest),
  },
  responses: {
    200: json(
      "Each recipient's result, in the order given; each is a Sent log row.",
      z.object({ results: z.array(RecipientResult) }),
    ),
    ...errors,
    404: json("Nothing published yet, or this email isn't in the published Version.", ErrorBody),
    409: json("`sending_off`: the Workspace sends from its own app.", ErrorBody),
  },
});

const sentQuery = z.object({
  /** `true` for the Test inbox; `false` (the default) for real sends. */
  test: z.enum(["true", "false"]).default("false"),
  /** A `sentAt` from the last page, for the next. */
  before: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const listSentEmails = createRoute({
  method: "get",
  path: "/v1/sent",
  summary: "The Sent log of the last 30 days, newest first; `?test=true` for the Test inbox",
  request: { query: sentQuery },
  responses: {
    200: json(
      "A page of sent emails, and `before` for the next one (null at the end).",
      z.object({ emails: z.array(SentEmail), before: z.iso.datetime().nullable() }),
    ),
    ...errors,
  },
});

export const getSentEmail = createRoute({
  method: "get",
  path: "/v1/sent/{sentId}",
  summary: "One sent email, with its HTML for a test send in the Test inbox",
  request: { params: z.object({ sentId: z.string() }) },
  responses: {
    200: json("The email.", SentEmailWithHtml),
    ...errors,
    404: json("No such email.", ErrorBody),
  },
});

const sendingErrors = {
  ...errors,
  404: json("No such Account (for anyone but its Owners and Admins), or no connection.", ErrorBody),
  503: json(
    "`secrets_unavailable`: this API has no key to encrypt provider secrets with.",
    ErrorBody,
  ),
};

export const getWorkspaceSending = createRoute({
  method: "get",
  path: "/v1/sending",
  summary: "How this Workspace sends: its method and Provider connections (Managers)",
  responses: { 200: json("Its sending.", WorkspaceSending), ...errors },
});

export const getSendsFrom = createRoute({
  method: "get",
  path: "/v1/sending/from",
  summary:
    "Who this Workspace's emails come from, beside the Theme's sender fields: built-in sending's address and name (every member, for previews)",
  responses: { 200: json("Who its emails come from.", SendsFrom), ...errors },
});

export const setWorkspaceSendingMethod = createRoute({
  method: "patch",
  path: "/v1/sending",
  summary: "Choose this Workspace's Sending method, or null to follow its Account (Managers)",
  request: { body: jsonBody(z.strictObject({ method: SendingMethodSchema.nullable() })) },
  responses: { 200: json("Its sending.", WorkspaceSending), ...errors },
});

export const setWorkspaceConnection = createRoute({
  method: "put",
  path: "/v1/sending/connection",
  summary: "Connect this Workspace's own email provider, or change it (Managers, signed in)",
  request: { body: jsonBody(ProviderConnectionInput) },
  responses: { 200: json("Its sending.", WorkspaceSending), ...sendingErrors },
});

export const removeWorkspaceConnection = createRoute({
  method: "delete",
  path: "/v1/sending/connection",
  summary: "Disconnect this Workspace's own provider; its Account's is used, if any (Managers)",
  responses: { 200: json("Its sending.", WorkspaceSending), ...sendingErrors },
});

export const testWorkspaceConnection = createRoute({
  method: "post",
  path: "/v1/sending/connection/test",
  summary:
    "Send a short test through the provider this Workspace would use, to your own sign-in address (Managers, signed in)",
  request: {
    body: {
      required: false,
      content: {
        "application/json": {
          schema: z.strictObject({
            /** The sender; by default the Workspace's sender address. */
            from: z.email().max(254).optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: json("Sent.", ConnectionTestResult),
    ...sendingErrors,
    409: json("No provider connection to test.", ErrorBody),
    422: json("`no_sender_address`: say who it's from.", ErrorBody),
    502: json("`delivery_failed`: the provider refused it.", ErrorBody),
  },
});

const accountParam = z.object({ accountId: z.string() });

export const getAccountSending = createRoute({
  method: "get",
  path: "/v1/accounts/{accountId}/sending",
  summary: "How the Account's Workspaces send unless they say otherwise (its Owners and Admins)",
  request: { params: accountParam },
  responses: { 200: json("Its sending.", AccountSending), ...sendingErrors },
});

export const setAccountSendingMethod = createRoute({
  method: "patch",
  path: "/v1/accounts/{accountId}/sending",
  summary: "Choose the Account's Sending method (its Owners and Admins)",
  request: {
    params: accountParam,
    body: jsonBody(z.strictObject({ method: SendingMethodSchema })),
  },
  responses: { 200: json("Its sending.", AccountSending), ...sendingErrors },
});

export const setAccountConnection = createRoute({
  method: "put",
  path: "/v1/accounts/{accountId}/sending/connection",
  summary: "Connect the Account's email provider, for every Workspace without its own",
  request: { params: accountParam, body: jsonBody(ProviderConnectionInput) },
  responses: { 200: json("Its sending.", AccountSending), ...sendingErrors },
});

export const removeAccountConnection = createRoute({
  method: "delete",
  path: "/v1/accounts/{accountId}/sending/connection",
  summary: "Disconnect the Account's email provider",
  request: { params: accountParam },
  responses: { 200: json("Its sending.", AccountSending), ...sendingErrors },
});

export const testAccountConnection = createRoute({
  method: "post",
  path: "/v1/accounts/{accountId}/sending/connection/test",
  summary: "Send a short test through the Account's provider to your own sign-in address",
  request: {
    params: accountParam,
    body: jsonBody(z.strictObject({ from: z.email().max(254) })),
  },
  responses: {
    200: json("Sent.", ConnectionTestResult),
    ...sendingErrors,
    409: json("No provider connection to test.", ErrorBody),
    502: json("`delivery_failed`: the provider refused it.", ErrorBody),
  },
});

export type ProviderConnectionInput = z.input<typeof ProviderConnectionInput>;
export type ProviderConnectionSettings = z.output<typeof ProviderConnectionInput>;
export type ProviderConnection = z.infer<typeof ProviderConnection>;
export type WorkspaceSending = z.infer<typeof WorkspaceSending>;
export type AccountSending = z.infer<typeof AccountSending>;
export type SendsFrom = z.infer<typeof SendsFrom>;
export type SendRequest = z.input<typeof SendRequest>;
export type SendResult = z.infer<typeof SendResult>;
export type RecipientsSendRequest = z.input<typeof RecipientsSendRequest>;
export type RecipientResult = z.infer<typeof RecipientResult>;
export type SentEmail = z.infer<typeof SentEmail>;
export type SentEmailWithHtml = z.infer<typeof SentEmailWithHtml>;
