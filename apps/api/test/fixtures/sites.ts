/**
 * A local website for the tests that fetch from the API (link checks, `fetchPublic`): an https
 * and an http server on 127.0.0.1, with a self-signed certificate made at start for
 * `SITE_NAMES`, and a `network` that resolves the test's host names. 127.0.0.1 counts as public for the API only
 * on the fixture's own ports, so every other loopback, private and metadata address is still
 * refused as in production.
 */
import { createSign, generateKeyPairSync } from "node:crypto";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { isPublicAddress, type PublicNetwork } from "../../src/public-fetch.ts";

/** What a path on the site answers: a status, its headers, a body, and how long it waits first. */
interface Answer {
  status: number;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  /** Milliseconds before it answers. */
  delay?: number;
}

export interface FixtureSites {
  /** `https://<host>:<port>` for a host name the network resolves to the site. */
  https(host?: string): string;
  /** `http://<host>:<port>`. */
  http(host?: string): string;
  /** What `path` answers, for a method or both (GET and HEAD). */
  on(path: string, answer: Answer | ((request: IncomingMessage) => Answer)): void;
  /** Every request so far, as `METHOD path`. */
  requests: string[];
  /** The network the API's fetches go through: the site's names, and these as well. */
  network(extra?: Record<string, string[]>): PublicNetwork;
  close(): Promise<void>;
}

/** The site's main name. Any `*.test` name resolves to the site, unless `network` says otherwise. */
const SITE = "site.test";

/** The names its certificate is for (Node takes no wildcard of a top-level name, `*.test`). */
const SITE_NAMES = ["site.test", "other.test", "shop.test", "help.test", "localhost"];

export async function startFixtureSites(): Promise<FixtureSites> {
  const { cert, key } = selfSignedCertificate(SITE_NAMES);
  const answers = new Map<string, Answer | ((request: IncomingMessage) => Answer)>();
  const requests: string[] = [];
  const handler = (request: IncomingMessage, response: ServerResponse) => {
    const path = request.url ?? "/";
    requests.push(`${request.method ?? "GET"} ${path}`);
    const found = answers.get(`${request.method ?? "GET"} ${path}`) ?? answers.get(path);
    const answer: Answer =
      typeof found === "function" ? found(request) : (found ?? { status: 200, body: "ok" });
    const send = () => {
      response.writeHead(answer.status, answer.headers);
      response.end(request.method === "HEAD" ? undefined : answer.body);
    };
    if (answer.delay) setTimeout(send, answer.delay);
    else send();
  };
  const secure = createHttpsServer({ cert, key }, handler);
  const plain = createHttpServer(handler);
  const [httpsPort, httpPort] = await Promise.all([listen(secure), listen(plain)]);
  const ports = new Set([httpsPort, httpPort]);
  return {
    https: (host = SITE) => `https://${host}:${String(httpsPort)}`,
    http: (host = SITE) => `http://${host}:${String(httpPort)}`,
    on: (path, answer) => void answers.set(path, answer),
    requests,
    network: (extra = {}) => ({
      ca: cert,
      resolve: async (hostname) => {
        const listed = extra[hostname];
        if (listed)
          return listed.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
        if (hostname.endsWith(".test")) return [{ address: "127.0.0.1", family: 4 }];
        throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: "ENOTFOUND" });
      },
      // The fixture's own ports on 127.0.0.1 stand in for the public internet.
      isPublic: (address, port) =>
        address === "127.0.0.1" ? ports.has(port) : isPublicAddress(address),
    }),
    close: async () => {
      for (const server of [secure, plain]) {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
    },
  };
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)),
  );
}

/**
 * A self-signed P-256 certificate for `names`, valid from yesterday for a year, in PEM: just
 * enough DER (X.509 v3 with a subjectAltName) for Node's TLS to serve it and trust it as a CA.
 */
function selfSignedCertificate(names: string[]): { cert: string; key: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const ecdsaWithSha256 = sequence(oid("1.2.840.10045.4.3.2"));
  const name = sequence(set(sequence(oid("2.5.4.3"), tlv(0x0c, Buffer.from("Livery test")))));
  const day = 24 * 60 * 60 * 1000;
  const validity = sequence(
    utcTime(new Date(Date.now() - day)),
    utcTime(new Date(Date.now() + 365 * day)),
  );
  const altNames = sequence(...names.map((dns) => tlv(0x82, Buffer.from(dns))));
  const extensions = tlv(
    0xa3,
    sequence(
      sequence(oid("2.5.29.19"), tlv(0x04, sequence(tlv(0x01, Buffer.from([0xff]))))),
      sequence(oid("2.5.29.17"), tlv(0x04, altNames)),
    ),
  );
  const tbs = sequence(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))),
    tlv(
      0x02,
      Buffer.from([1, ...Array.from({ length: 7 }, () => Math.floor(Math.random() * 256))]),
    ),
    ecdsaWithSha256,
    name,
    validity,
    name,
    publicKey.export({ type: "spki", format: "der" }),
    extensions,
  );
  const signer = createSign("sha256");
  signer.update(tbs);
  const signature = signer.sign(privateKey);
  const der = sequence(
    tbs,
    ecdsaWithSha256,
    tlv(0x03, Buffer.concat([Buffer.from([0]), signature])),
  );
  return {
    cert: pem("CERTIFICATE", der),
    key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}

function pem(label: string, bytes: Buffer): string {
  return `-----BEGIN ${label}-----\n${bytes.toString("base64").replace(/.{64}/g, "$&\n").replace(/\n?$/, "\n")}-----END ${label}-----\n`;
}

function tlv(tag: number, value: Buffer): Buffer {
  const length = value.length;
  const header =
    length < 0x80
      ? Buffer.from([tag, length])
      : length < 0x100
        ? Buffer.from([tag, 0x81, length])
        : Buffer.from([tag, 0x82, length >> 8, length & 0xff]);
  return Buffer.concat([header, value]);
}

function sequence(...parts: Buffer[]): Buffer {
  return tlv(0x30, Buffer.concat(parts));
}

function set(...parts: Buffer[]): Buffer {
  return tlv(0x31, Buffer.concat(parts));
}

function oid(dotted: string): Buffer {
  const [first = 0, second = 0, ...rest] = dotted.split(".").map(Number);
  const bytes = [first * 40 + second];
  for (const part of rest) {
    const chunk = [part & 0x7f];
    for (let value = part >> 7; value > 0; value >>= 7) chunk.unshift((value & 0x7f) | 0x80);
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}

function utcTime(date: Date): Buffer {
  const text = date.toISOString().replace(/[-:T]/g, "").slice(2, 14);
  return tlv(0x17, Buffer.from(`${text}Z`));
}
