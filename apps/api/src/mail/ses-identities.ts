/**
 * Built-in sending's own domains (docs/adr/0059) as Amazon SES domain identities, through the SES
 * v2 API (https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_CreateEmailIdentity.html,
 * `GetEmailIdentity`, `PutEmailIdentityMailFromAttributes`, `DeleteEmailIdentity`), signed by
 * aws4fetch over an injectable `fetch` like the SES sender (ses.ts). Each identity has Easy DKIM
 * (three CNAMEs) and a custom MAIL FROM domain (an MX and an SPF record), so bounces come back to
 * SES under the customer's own domain and SPF aligns.
 *
 * Tests and development use `createMemoryIdentities()`, which never leaves the process.
 */
import { randomBytes } from "node:crypto";
import { AwsClient } from "aws4fetch";
import type { SendingDomainStatus } from "@livery/contract";
import type { AwsCredentials } from "./ses.ts";

/** What SES says about a domain identity. */
export interface DomainIdentity {
  /** Easy DKIM's tokens: `<token>._domainkey.<domain>` CNAMEs `<token>.dkim.amazonses.com`. */
  dkimTokens: string[];
  dkimStatus: SendingDomainStatus;
  mailFromStatus: SendingDomainStatus;
  /** Whether SES lets Livery send from the domain (its DKIM records are found). */
  verified: boolean;
}

export interface SendingIdentities {
  /** The host a MAIL FROM domain's MX record names: SES's feedback endpoint in its region. */
  readonly mailFromMx: string;
  /**
   * Creates the domain's identity with Easy DKIM and `mailFromDomain` as its MAIL FROM domain,
   * or, if Livery's SES already has one, starts it over. Returns what SES said.
   */
  create(domain: string, mailFromDomain: string): Promise<DomainIdentity>;
  /** What SES says now; undefined when it has no such identity. */
  get(domain: string): Promise<DomainIdentity | undefined>;
  /** Deletes the identity, if there is one. */
  remove(domain: string): Promise<void>;
}

export class IdentityError extends Error {
  override readonly name = "IdentityError";
}

export interface SesIdentitySettings {
  region: string;
  credentials: AwsCredentials;
  fetch?: typeof fetch;
}

interface SesIdentityBody {
  VerifiedForSendingStatus?: boolean;
  DkimAttributes?: { Status?: string; Tokens?: string[] };
  MailFromAttributes?: { MailFromDomainStatus?: string };
}

/** SES's statuses (PENDING, SUCCESS, FAILED, TEMPORARY_FAILURE, NOT_STARTED) in Livery's words. */
function statusOf(status: string | undefined): SendingDomainStatus {
  if (status === "SUCCESS") return "verified";
  if (status === "FAILED") return "failed";
  return "pending";
}

function identityOf(body: SesIdentityBody): DomainIdentity {
  return {
    dkimTokens: body.DkimAttributes?.Tokens ?? [],
    dkimStatus: statusOf(body.DkimAttributes?.Status),
    mailFromStatus: statusOf(body.MailFromAttributes?.MailFromDomainStatus),
    verified: body.VerifiedForSendingStatus === true,
  };
}

/** SES's REST-JSON error type, from its header (`Type:namespace`). */
function errorType(response: Response): string {
  return (response.headers.get("x-amzn-errortype") ?? "unknown").split(":")[0]!;
}

async function refused(response: Response, what: string): Promise<IdentityError> {
  return new IdentityError(
    `SES refused to ${what} (${String(response.status)} ${errorType(response)}): ${await response.text()}`,
  );
}

export function sesIdentities(settings: SesIdentitySettings): SendingIdentities {
  const fetchFn = settings.fetch ?? globalThis.fetch;
  const signer = new AwsClient({
    ...settings.credentials,
    service: "ses",
    region: settings.region,
  });
  const base = `https://email.${settings.region}.amazonaws.com/v2/email/identities`;
  const identityUrl = (domain: string) => `${base}/${encodeURIComponent(domain)}`;

  async function call(method: string, url: string, body?: unknown): Promise<Response> {
    const signed = await signer.sign(url, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      aws: { allHeaders: true },
    });
    try {
      return await fetchFn(signed);
    } catch (error) {
      throw new IdentityError(`SES could not be reached: ${String(error)}`);
    }
  }

  const identities: SendingIdentities = {
    mailFromMx: `feedback-smtp.${settings.region}.amazonses.com`,

    async create(domain, mailFromDomain) {
      let created = await call("POST", base, { EmailIdentity: domain });
      if (!created.ok && errorType(created) === "AlreadyExistsException") {
        // Left over from an earlier attempt: start it over, so DKIM's 72 hours start again.
        await identities.remove(domain);
        created = await call("POST", base, { EmailIdentity: domain });
      }
      if (!created.ok) throw await refused(created, `create ${domain}`);
      const body = (await created.json()) as SesIdentityBody;
      const mailFrom = await call("PUT", `${identityUrl(domain)}/mail-from`, {
        MailFromDomain: mailFromDomain,
        // Until the MX is found, SES sends with its own MAIL FROM rather than refusing.
        BehaviorOnMxFailure: "USE_DEFAULT_VALUE",
      });
      if (!mailFrom.ok) throw await refused(mailFrom, `set ${domain}'s MAIL FROM domain`);
      return { ...identityOf(body), mailFromStatus: "pending" };
    },

    async get(domain) {
      const response = await call("GET", identityUrl(domain));
      if (response.status === 404) return undefined;
      if (!response.ok) throw await refused(response, `read ${domain}`);
      return identityOf((await response.json()) as SesIdentityBody);
    },

    async remove(domain) {
      const response = await call("DELETE", identityUrl(domain));
      if (!response.ok && response.status !== 404)
        throw await refused(response, `delete ${domain}`);
    },
  };
  return identities;
}

/** Identities kept in memory, for tests and development: a domain verifies when told to. */
export interface MemoryIdentities extends SendingIdentities {
  /** The identities, by domain. */
  readonly identities: ReadonlyMap<string, DomainIdentity & { mailFromDomain: string }>;
  /** As if SES found every DNS record of `domain`. */
  verify(domain: string): boolean;
  /** As if SES gave up looking (72 hours without the DKIM records). */
  fail(domain: string): boolean;
}

export function createMemoryIdentities(region = "us-east-1"): MemoryIdentities {
  const identities = new Map<string, DomainIdentity & { mailFromDomain: string }>();
  const set = (domain: string, status: SendingDomainStatus) => {
    const identity = identities.get(domain);
    if (!identity) return false;
    identities.set(domain, {
      ...identity,
      dkimStatus: status,
      mailFromStatus: status,
      verified: status === "verified",
    });
    return true;
  };
  const copy = (identity: DomainIdentity): DomainIdentity => ({
    dkimTokens: [...identity.dkimTokens],
    dkimStatus: identity.dkimStatus,
    mailFromStatus: identity.mailFromStatus,
    verified: identity.verified,
  });
  return {
    identities,
    mailFromMx: `feedback-smtp.${region}.amazonses.com`,
    async create(domain, mailFromDomain) {
      const identity = {
        dkimTokens: Array.from({ length: 3 }, () => randomBytes(16).toString("hex")),
        dkimStatus: "pending" as const,
        mailFromStatus: "pending" as const,
        verified: false,
        mailFromDomain,
      };
      identities.set(domain, identity);
      return copy(identity);
    },
    async get(domain) {
      const identity = identities.get(domain);
      return identity && copy(identity);
    },
    async remove(domain) {
      identities.delete(domain);
    },
    verify: (domain) => set(domain, "verified"),
    fail: (domain) => set(domain, "failed"),
  };
}
