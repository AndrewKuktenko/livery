/**
 * The one way the API fetches a URL that a draft or a person gave it (docs/adr/0058): the link
 * check before a publish, and preview screenshots' images and fonts.
 * Such a URL could name an address inside Livery's own network (a server-side request forgery),
 * so `fetchPublic` only speaks http and https, and only to public addresses: every address a
 * name resolves to is checked, the connection goes to the checked address (so a second DNS
 * answer can't send it elsewhere), and each redirect is checked the same way. It follows at most
 * 3 redirects, stops after 5 seconds, and reads at most `maxBytes` of the body.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/**
 * Addresses inside Livery's network or nobody's: loopback, private, link-local (cloud metadata),
 * carrier-grade NAT, multicast, documentation and reserved ranges, and IPv6 forms that can embed
 * an IPv4 address. Two lists: Node checks an IPv4 address against a list's IPv4-mapped IPv6
 * rules too, so `::ffff:0:0/96` in a shared list made every IPv4 address look private.
 */
const NOT_PUBLIC_V4 = new BlockList();
const NOT_PUBLIC_V6 = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  NOT_PUBLIC_V4.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 96], // unspecified, loopback and the deprecated IPv4-compatible ::a.b.c.d
  ["::ffff:0:0", 96], // IPv4-mapped
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7], // unique local, Fly.io's private network (fdaa::/16) among them
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  NOT_PUBLIC_V6.addSubnet(network, prefix, "ipv6");
}

/** Whether `address` (an IP address) is on the public internet. Anything else is false. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  return family === 4
    ? !NOT_PUBLIC_V4.check(address, "ipv4")
    : !NOT_PUBLIC_V6.check(address, "ipv6");
}

/** One address a host name resolves to. */
export interface ResolvedAddress {
  address: string;
  family: number;
}

/**
 * How `fetchPublic` reaches the internet. Production leaves it out; tests point names at a local
 * fixture site and trust its certificate.
 */
export interface PublicNetwork {
  /** Every address of a host name. Defaults to the system's resolver. */
  resolve?: (hostname: string) => Promise<ResolvedAddress[]>;
  /** Whether a connection to `address` on `port` may be made. Defaults to `isPublicAddress`. */
  isPublic?: (address: string, port: number) => boolean;
  /** Certificate authorities to trust besides the system's (PEM). */
  ca?: string;
}

export interface PublicFetchOptions {
  method?: "GET" | "HEAD";
  headers?: Readonly<Record<string, string>>;
  /** `follow` (the default) follows redirects; `manual` returns a redirect as it is. */
  redirect?: "follow" | "manual";
  /** The most redirects followed. 3 by default; one more fails as `redirects`. */
  maxRedirects?: number;
  /** For the whole fetch, redirects included. 5 seconds by default. */
  timeoutMs?: number;
  /** The largest body read; a bigger one fails as `too_large`. 5 MB by default. */
  maxBytes?: number;
  /** False resolves once the headers arrive, reading no body. */
  readBody?: boolean;
  network?: PublicNetwork;
}

export interface PublicResponse {
  status: number;
  /** The URL that answered, after any redirects. */
  url: string;
  /** Each header once, lower-cased (a repeated one joined with ", "). */
  headers: Record<string, string>;
  /** Empty for HEAD and without `readBody`. */
  body: Uint8Array;
  /** How many redirects were followed. */
  redirects: number;
}

/**
 * Why a fetch was refused or didn't finish: not http(s) (`scheme`), a non-public address
 * (`not_public`), a name that doesn't resolve (`dns`), too many redirects, out of time, a body
 * over the cap, or anything else on the way (`network`: refused, reset, a bad certificate).
 */
export const PUBLIC_FETCH_FAILURES = [
  "scheme",
  "not_public",
  "dns",
  "redirects",
  "timeout",
  "too_large",
  "network",
] as const;
export type PublicFetchFailure = (typeof PUBLIC_FETCH_FAILURES)[number];

export class PublicFetchError extends Error {
  override name = "PublicFetchError";
  readonly reason: PublicFetchFailure;
  constructor(reason: PublicFetchFailure, message: string) {
    super(message);
    this.reason = reason;
  }
}

const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_MAX_REDIRECTS = 3;
const DEFAULT_MAX_BYTES = 5_000_000;
const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/** Fetches `url` from the public internet only; see the module's comment for the rules. */
export async function fetchPublic(
  url: string,
  options: PublicFetchOptions = {},
): Promise<PublicResponse> {
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // DNS can't be cancelled, so the time runs out beside the fetch, which then stops.
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new PublicFetchError("timeout", `${url} didn't answer within ${String(timeout)} ms`));
    }, timeout);
  });
  const fetched = follow(url, options, abort.signal);
  fetched.catch(() => undefined);
  try {
    return await Promise.race([fetched, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

async function follow(
  first: string,
  options: PublicFetchOptions,
  signal: AbortSignal,
): Promise<PublicResponse> {
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  let method = options.method ?? "GET";
  let url = first;
  for (let redirects = 0; ; redirects++) {
    const target = parseTarget(url);
    const address = await publicAddress(target, options.network);
    const response = await send(target.url, method, address, options, signal);
    const location = response.headers.location;
    if (options.redirect === "manual" || !REDIRECTS.has(response.statusCode ?? 0) || !location) {
      return { ...(await read(response, method, options)), url, redirects };
    }
    response.destroy();
    if (redirects >= maxRedirects) {
      throw new PublicFetchError(
        "redirects",
        `${first} redirects more than ${String(maxRedirects)} times`,
      );
    }
    url = new URL(location, url).href;
    // A 303 is fetched with GET; the others keep the method.
    if (response.statusCode === 303 && method !== "HEAD") method = "GET";
  }
}

interface Target {
  url: URL;
  host: string;
  port: number;
}

function parseTarget(text: string): Target {
  if (!URL.canParse(text)) throw new PublicFetchError("scheme", `"${text}" isn't a URL`);
  const url = new URL(text);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new PublicFetchError(
      "scheme",
      `${url.protocol} URLs aren't fetched, only http and https`,
    );
  }
  const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
  const port = url.port === "" ? (url.protocol === "https:" ? 443 : 80) : Number(url.port);
  return { url, host, port };
}

/** The address to connect to: the first of the host's, once every one of them is public. */
async function publicAddress(
  { host, port }: Target,
  network: PublicNetwork = {},
): Promise<ResolvedAddress> {
  const isPublic = network.isPublic ?? ((address: string) => isPublicAddress(address));
  let addresses: ResolvedAddress[];
  if (isIP(host) !== 0) {
    addresses = [{ address: host, family: isIP(host) }];
  } else {
    try {
      addresses = await (network.resolve ?? resolveAll)(host);
    } catch (error) {
      throw new PublicFetchError("dns", `${host} can't be found: ${(error as Error).message}`);
    }
  }
  if (addresses.length === 0) throw new PublicFetchError("dns", `${host} has no address`);
  if (!addresses.every(({ address }) => isPublic(address, port))) {
    throw new PublicFetchError("not_public", `${host} isn't a public address`);
  }
  return addresses[0]!;
}

async function resolveAll(hostname: string): Promise<ResolvedAddress[]> {
  return dnsLookup(hostname, { all: true, verbatim: true });
}

/** One request to `url`, connected to `address` whatever DNS says now. */
function send(
  url: URL,
  method: "GET" | "HEAD",
  address: ResolvedAddress,
  options: PublicFetchOptions,
  signal: AbortSignal,
): Promise<IncomingMessage> {
  // The checked address, so the connection can't go anywhere else (DNS rebinding).
  const pinned = ((_hostname, lookupOptions, callback) => {
    if (lookupOptions.all) {
      (callback as (error: null, addresses: ResolvedAddress[]) => void)(null, [address]);
    } else callback(null, address.address, address.family);
  }) as LookupFunction;
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const outgoing = request(
      url,
      {
        method,
        headers: { "user-agent": USER_AGENT, accept: "*/*", ...options.headers },
        lookup: pinned,
        signal,
        ...(options.network?.ca !== undefined && { ca: options.network.ca }),
      },
      resolve,
    );
    outgoing.on("error", (error) =>
      reject(
        signal.aborted ? error : new PublicFetchError("network", `${url.href}: ${error.message}`),
      ),
    );
    outgoing.end();
  });
}

const USER_AGENT = "Mozilla/5.0 (compatible; Livery/1; +https://liverymail.com)";

async function read(
  response: IncomingMessage,
  method: "GET" | "HEAD",
  options: PublicFetchOptions,
): Promise<Omit<PublicResponse, "url" | "redirects">> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(response.headers)) {
    if (value !== undefined) headers[name] = Array.isArray(value) ? value.join(", ") : value;
  }
  const status = response.statusCode ?? 502;
  if (method === "HEAD" || options.readBody === false) {
    response.destroy();
    return { status, headers, body: new Uint8Array() };
  }
  const max = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const declared = Number(headers["content-length"]);
  if (Number.isFinite(declared) && declared > max) {
    response.destroy();
    throw new PublicFetchError("too_large", `The answer is over ${String(max)} bytes`);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > max) {
      response.destroy();
      throw new PublicFetchError("too_large", `The answer is over ${String(max)} bytes`);
    }
    chunks.push(chunk);
  }
  return { status, headers, body: new Uint8Array(Buffer.concat(chunks)) };
}
