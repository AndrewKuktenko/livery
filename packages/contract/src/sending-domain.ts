import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";

/**
 * A Sending domain for built-in sending (docs/adr/0059): the Account's, which every Workspace of
 * it sends from (docs/adr/0078), or a Workspace's own, which wins for that Workspace. Until one
 * is verified, built-in sending's emails come from `<workspace slug>@<Livery's sending domain>`,
 * and the Account's emails from there are capped at 100 a day until its own domain is verified. Its Manager names the address emails
 * should come from; Livery creates an Amazon SES identity for the address's domain and shows the
 * DNS records to add. A worker (and the editor, while it's open) checks until SES finds them;
 * from then on built-in sending sends from that address.
 */

/** Where a Sending domain is: waiting for its DNS records, verified, or given up on by SES. */
export const SENDING_DOMAIN_STATUSES = ["pending", "verified", "failed"] as const;
export type SendingDomainStatus = (typeof SENDING_DOMAIN_STATUSES)[number];

/** What a DNS record is for. */
export const DNS_RECORD_PURPOSES = ["dkim", "mail_from_mx", "mail_from_spf", "dmarc"] as const;
export type DnsRecordPurpose = (typeof DNS_RECORD_PURPOSES)[number];

/** Why Livery paused an Account's built-in sending (docs/adr/0059). */
export const SENDING_PAUSE_REASONS = ["bounces", "complaints"] as const;
export type SendingPauseReason = (typeof SENDING_PAUSE_REASONS)[number];

/** Emails a day an Account's Workspaces may send from Livery's own address, until verified. */
export const UNVERIFIED_DAILY_CAP = 100;

export const DnsRecord = z
  .object({
    type: z.enum(["CNAME", "MX", "TXT"]),
    purpose: z.enum(DNS_RECORD_PURPOSES),
    /** The full name, such as `abc._domainkey.acme.example`. */
    name: z.string(),
    /** The name without the domain, as most DNS providers ask for it: `abc._domainkey`. */
    host: z.string(),
    value: z.string(),
    /** An MX record's priority; null for the others. */
    priority: z.number().int().nullable(),
    /** `recommended` for the DMARC record, which SES doesn't check. */
    status: z.enum(["pending", "verified", "failed", "recommended"]),
  })
  .openapi("DnsRecord");

export const SendingDomain = z
  .object({
    domain: z.string().openapi({ example: "acme.example" }),
    /** The address built-in sending sends from once the domain is verified. */
    fromAddress: z.email().openapi({ example: "bookings@acme.example" }),
    status: z.enum(SENDING_DOMAIN_STATUSES),
    records: z.array(DnsRecord),
    createdAt: z.iso.datetime(),
    /** When Livery last asked SES; null before the first check. */
    checkedAt: z.iso.datetime().nullable(),
    verifiedAt: z.iso.datetime().nullable(),
  })
  .openapi("SendingDomain");

/** The Account's Sending domain as one of its Workspaces sees it: which, and whether verified. */
export const AccountDomainSummary = z
  .object({
    domain: z.string(),
    fromAddress: z.email(),
    status: z.enum(SENDING_DOMAIN_STATUSES),
  })
  .openapi("AccountDomainSummary");

/** How built-in sending sends for this Workspace now, and its own domain if it has one. */
export const BuiltinSendingStatus = z
  .object({
    /**
     * The address built-in sending's emails come from now: the Workspace's own verified domain's,
     * else its Account's (docs/adr/0078), else Livery's.
     */
    sendsFrom: z.email(),
    /** Livery's address for this Workspace, used until a domain is verified. */
    liveryAddress: z.email(),
    /** The Workspace's own domain. */
    domain: SendingDomain.nullable(),
    /** The Account's domain, which the Workspace sends from without a verified one of its own. */
    accountDomain: AccountDomainSummary.nullable(),
    /**
     * The daily cap while emails come from Livery's address; null once the Workspace's or the
     * Account's domain is verified.
     */
    dailyCap: z.object({ limit: z.number().int(), sentToday: z.number().int() }).nullable(),
    /** Set when Livery paused the Account's built-in sending over bounces or complaints. */
    paused: z.object({ since: z.iso.datetime(), reason: z.enum(SENDING_PAUSE_REASONS) }).nullable(),
    /** Whether own domains can be set up on this Livery (it has SES identities to make). */
    domainsAvailable: z.boolean(),
  })
  .openapi("BuiltinSendingStatus");

/** An Account's own Sending domain (docs/adr/0078), and the Account-wide cap until it's verified. */
export const AccountSendingDomainStatus = z
  .object({
    domain: SendingDomain.nullable(),
    /** The Account-wide cap on emails from Livery's address; null once its domain is verified. */
    dailyCap: z.object({ limit: z.number().int(), sentToday: z.number().int() }).nullable(),
    paused: z.object({ since: z.iso.datetime(), reason: z.enum(SENDING_PAUSE_REASONS) }).nullable(),
    domainsAvailable: z.boolean(),
  })
  .openapi("AccountSendingDomainStatus");

export const SetSendingDomain = z
  .strictObject({
    /** The address emails should come from; its domain is the one to verify. */
    fromAddress: z.email().max(254).openapi({ example: "bookings@acme.example" }),
  })
  .openapi("SetSendingDomain");

const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});
const errors = {
  400: json("Invalid input.", ErrorBody),
  401: json("Not signed in, or an unknown key.", ErrorBody),
  403: json("Not a Manager of this Workspace.", ErrorBody),
  503: json("`sending_unavailable`: own domains aren't switched on here.", ErrorBody),
};

export const getSendingDomain = createRoute({
  method: "get",
  path: "/v1/sending/domain",
  summary:
    "Who built-in sending's emails come from, the Workspace's own domain and its DNS records (Managers)",
  responses: { 200: json("Built-in sending for this Workspace.", BuiltinSendingStatus), ...errors },
});

export const setSendingDomain = createRoute({
  method: "put",
  path: "/v1/sending/domain",
  summary:
    "Send from your own domain: name the address, and add the DNS records it shows (Managers, signed in)",
  request: {
    body: { required: true, content: { "application/json": { schema: SetSendingDomain } } },
  },
  responses: {
    200: json(
      "The domain, waiting for its DNS records (or the address changed).",
      BuiltinSendingStatus,
    ),
    ...errors,
    409: json("`domain_in_use`: another Workspace sends from this domain.", ErrorBody),
    422: json("`domain_not_allowed`: Livery's own domains can't be used.", ErrorBody),
  },
});

export const checkSendingDomain = createRoute({
  method: "post",
  path: "/v1/sending/domain/check",
  summary: "Ask SES now whether the domain's DNS records are in place (Managers)",
  responses: {
    200: json("Built-in sending for this Workspace, checked.", BuiltinSendingStatus),
    ...errors,
    404: json("No domain to check.", ErrorBody),
  },
});

export const removeSendingDomain = createRoute({
  method: "delete",
  path: "/v1/sending/domain",
  summary: "Stop sending from your own domain: emails come from Livery's address again (Managers)",
  responses: { 200: json("Built-in sending for this Workspace.", BuiltinSendingStatus), ...errors },
});

const accountParam = z.object({ accountId: z.string() });
const accountErrors = {
  ...errors,
  403: json(
    "Your Account role can't set up its sending: only Owners set up its domain.",
    ErrorBody,
  ),
  404: json("No such Account.", ErrorBody),
};

export const getAccountSendingDomain = createRoute({
  method: "get",
  path: "/v1/accounts/{accountId}/sending/domain",
  summary:
    "The Account's own domain, which every Workspace of it without one of its own sends from (its Owners and Admins see it; its Owners set it up)",
  request: { params: accountParam },
  responses: {
    200: json("The Account's domain and daily cap.", AccountSendingDomainStatus),
    ...accountErrors,
  },
});

export const setAccountSendingDomain = createRoute({
  method: "put",
  path: "/v1/accounts/{accountId}/sending/domain",
  summary:
    "Send every Workspace's emails from the Account's own domain: name the address, and add the DNS records it shows (signed in)",
  request: {
    params: accountParam,
    body: { required: true, content: { "application/json": { schema: SetSendingDomain } } },
  },
  responses: {
    200: json("The domain, waiting for its DNS records.", AccountSendingDomainStatus),
    ...accountErrors,
    409: json("`domain_in_use`: another Account or Workspace sends from it.", ErrorBody),
    422: json("`domain_not_allowed`: Livery's own domains can't be used.", ErrorBody),
  },
});

export const checkAccountSendingDomain = createRoute({
  method: "post",
  path: "/v1/accounts/{accountId}/sending/domain/check",
  summary: "Ask SES now whether the Account domain's DNS records are in place",
  request: { params: accountParam },
  responses: {
    200: json("The Account's domain, checked.", AccountSendingDomainStatus),
    ...accountErrors,
    404: json("No such Account, or no domain to check.", ErrorBody),
  },
});

export const removeAccountSendingDomain = createRoute({
  method: "delete",
  path: "/v1/accounts/{accountId}/sending/domain",
  summary: "Stop sending from the Account's domain (signed in)",
  request: { params: accountParam },
  responses: {
    200: json("The Account's sending without a domain.", AccountSendingDomainStatus),
    ...accountErrors,
  },
});

export type DnsRecord = z.infer<typeof DnsRecord>;
export type SendingDomain = z.infer<typeof SendingDomain>;
export type BuiltinSendingStatus = z.infer<typeof BuiltinSendingStatus>;
export type AccountSendingDomainStatus = z.infer<typeof AccountSendingDomainStatus>;
export type AccountDomainSummary = z.infer<typeof AccountDomainSummary>;
