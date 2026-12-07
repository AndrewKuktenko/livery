/**
 * Provider connections deliver through the same send adapters customers run themselves
 * (`@liverymail/send-*`), here on the API's side (docs/adr/0051). This module turns a stored
 * connection (its settings and opened secrets) into an adapter, and guards the one setting a
 * customer can point anywhere: an SMTP host.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { Provider, ProviderConnectionSettings } from "@livery/contract";
import { mailgunAdapter } from "@liverymail/send-mailgun";
import { resendAdapter } from "@liverymail/send-resend";
import { sendgridAdapter } from "@liverymail/send-sendgrid";
import { sesAdapter } from "@liverymail/send-ses";
import { smtpAdapter } from "@liverymail/send-smtp";
import type { SendAdapter } from "liverymail";
import { isPublicAddress } from "./public-fetch.ts";

/** What a connection keeps encrypted. Each provider uses its own. */
export interface ProviderSecrets {
  password?: string;
  apiKey?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
}

export interface ProviderDeps {
  /** The providers' HTTP APIs: the global `fetch`, or a fake in tests. */
  fetch?: typeof fetch;
  /**
   * Development and tests only: SMTP may reach this machine and private networks, on any port,
   * and accepts a certificate it can't verify (a local test server's). Never in production.
   */
  allowPrivateHosts?: boolean;
}

/** A connection that can't be used as set up. `code` goes to the caller and the Sent log. */
export class ProviderError extends Error {
  override readonly name = "ProviderError";
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** The secret each provider shows the last 4 characters of. */
export function mainSecret(provider: Provider, secrets: ProviderSecrets): string | undefined {
  return secrets[MAIN_SECRET[provider]];
}

const MAIN_SECRET: Record<Provider, keyof ProviderSecrets> = {
  smtp: "password",
  ses: "secretAccessKey",
  mailgun: "apiKey",
  resend: "apiKey",
  sendgrid: "apiKey",
};

/** The ports mail submission uses. Others would let a connection probe arbitrary services. */
const SMTP_PORTS = new Set([25, 465, 587, 2525]);

export async function providerAdapter(
  settings: ProviderConnectionSettings,
  secrets: ProviderSecrets,
  deps: ProviderDeps,
): Promise<SendAdapter> {
  const { fetch } = deps;
  switch (settings.provider) {
    case "smtp": {
      const address = await publicAddress(settings.host, deps);
      if (!deps.allowPrivateHosts && !SMTP_PORTS.has(settings.port)) {
        throw new ProviderError(
          "smtp_port_not_allowed",
          `Port ${settings.port} isn't a mail port: use 587, 465, 25 or 2525`,
        );
      }
      return smtpAdapter({
        // The address checked, so a second lookup can't land somewhere else.
        host: address,
        port: settings.port,
        secure: settings.security === "tls",
        requireTLS: settings.security === "starttls",
        tls: { servername: settings.host, rejectUnauthorized: !deps.allowPrivateHosts },
        ...(settings.username && {
          auth: { user: settings.username, pass: secrets.password ?? "" },
        }),
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
      });
    }
    case "mailgun":
      return mailgunAdapter({
        apiKey: secrets.apiKey ?? "",
        domain: settings.domain,
        baseUrl: settings.region === "eu" ? "https://api.eu.mailgun.net" : undefined,
        fetch,
      });
    case "ses":
      return sesAdapter({
        region: settings.region,
        credentials: {
          accessKeyId: secrets.accessKeyId ?? "",
          secretAccessKey: secrets.secretAccessKey ?? "",
        },
        fetch,
      });
    case "resend":
      return resendAdapter({ apiKey: secrets.apiKey ?? "", fetch });
    case "sendgrid":
      return sendgridAdapter({
        apiKey: secrets.apiKey ?? "",
        baseUrl: settings.region === "eu" ? "https://api.eu.sendgrid.com" : undefined,
        fetch,
      });
    default:
      // A row written by a later Livery, read by this one.
      throw new ProviderError("unknown_provider", "This provider isn't supported here");
  }
}

/** The SMTP host's address, refused when it (or any of its addresses) isn't on the internet. */
async function publicAddress(host: string, deps: ProviderDeps): Promise<string> {
  const bare = host.replace(/^\[(.*)\]$/, "$1");
  let addresses: string[];
  try {
    addresses = isIP(bare) ? [bare] : (await lookup(bare, { all: true })).map((a) => a.address);
  } catch {
    throw new ProviderError("smtp_host_unknown", `No such SMTP host: ${host}`);
  }
  if (!deps.allowPrivateHosts && !addresses.every(isPublicAddress)) {
    throw new ProviderError(
      "smtp_host_not_allowed",
      `${host} is a private or local address; use your provider's public SMTP host`,
    );
  }
  return addresses[0]!;
}
