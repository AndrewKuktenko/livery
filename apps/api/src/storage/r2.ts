/**
 * Cloudflare R2 through its S3-compatible API, signed with SigV4 by aws4fetch over an injectable
 * `fetch` (tests pass a fake bucket; production uses the global one). This is the one module
 * that talks to R2: the bundle store here, and image uploads (#16) on the same `R2Bucket`.
 */
import { createHash } from "node:crypto";
import { AwsClient } from "aws4fetch";
import {
  bundleObjectKey,
  manifestObjectKey,
  ownerPrefix,
  type BundleStore,
} from "./bundle-store.ts";

export interface R2Config {
  /** The S3 API endpoint, `https://<id>.r2.cloudflarestorage.com` (shown on the bucket's page). */
  endpoint: string;
  bucket: string;
  /** An R2 API token's S3 credentials, scoped to this bucket with Object Read & Write. */
  accessKeyId: string;
  secretAccessKey: string;
  fetch?: typeof fetch;
}

/** Objects in one bucket, by key. */
export interface R2Bucket {
  put(key: string, body: Uint8Array | string, contentType: string): Promise<void>;
  /** The object's bytes, or undefined if there is no such key. */
  get(key: string): Promise<Uint8Array | undefined>;
  /** Every key that starts with `prefix`, read to the end of the listing. */
  list(prefix: string): Promise<string[]>;
  /** Removes the object. One that is already gone is no failure. */
  remove(key: string): Promise<void>;
}

/** Removes every object under an owner's prefix (`<id>/`), and says how many. */
export async function removeAllUnder(bucket: R2Bucket, ownerId: string): Promise<number> {
  const keys = await bucket.list(ownerPrefix(ownerId));
  for (const key of keys) await bucket.remove(key);
  return keys.length;
}

export function createR2Bucket(config: R2Config): R2Bucket {
  const signer = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: "s3",
    region: "auto",
  });
  const send = config.fetch ?? globalThis.fetch;
  const bucketUrl = `${config.endpoint.replace(/\/+$/, "")}/${encodeURIComponent(config.bucket)}`;
  const base = `${bucketUrl}/`;
  const urlOf = (key: string) => base + key.split("/").map(encodeURIComponent).join("/");

  /**
   * Signs the payload's SHA-256 (aws4fetch would otherwise send UNSIGNED-PAYLOAD), so R2 rejects
   * a body altered in transit, and signs every header, Content-Type included.
   */
  async function request(
    method: string,
    key: string,
    body: Uint8Array = new Uint8Array(),
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const payloadHash = createHash("sha256").update(body).digest("hex");
    const signed = await signer.sign(urlOf(key), {
      method,
      body: body.byteLength > 0 ? body : null,
      headers: { ...headers, "x-amz-content-sha256": payloadHash },
      aws: { allHeaders: true },
    });
    return send(signed);
  }

  return {
    async put(key, body, contentType) {
      const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
      const response = await request("PUT", key, bytes, { "content-type": contentType });
      if (!response.ok) throw await r2Error("PUT", key, response);
    },
    async get(key) {
      const response = await request("GET", key);
      if (response.status === 404) return undefined;
      if (!response.ok) throw await r2Error("GET", key, response);
      return new Uint8Array(await response.arrayBuffer());
    },
    // ListObjectsV2, a page (up to 1,000 keys) at a time until R2 says there is no more.
    async list(prefix) {
      const keys: string[] = [];
      for (let token: string | undefined; ;) {
        const query = new URLSearchParams({ "list-type": "2", prefix });
        if (token !== undefined) query.set("continuation-token", token);
        const signed = await signer.sign(`${bucketUrl}?${query.toString()}`, {
          method: "GET",
          headers: { "x-amz-content-sha256": EMPTY_SHA256 },
          aws: { allHeaders: true },
        });
        const response = await send(signed);
        if (!response.ok) throw await r2Error("LIST", prefix, response);
        const xml = await response.text();
        for (const [, key = ""] of xml.matchAll(/<Key>([^<]*)<\/Key>/g))
          keys.push(unescapeXml(key));
        token = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1];
        if (!/<IsTruncated>true<\/IsTruncated>/.test(xml) || token === undefined) return keys;
        token = unescapeXml(token);
      }
    },
    async remove(key) {
      const response = await request("DELETE", key);
      if (!response.ok && response.status !== 404) throw await r2Error("DELETE", key, response);
    },
  };
}

/** The SHA-256 of no bytes: what a request without a body signs as its payload. */
const EMPTY_SHA256 = createHash("sha256").update("").digest("hex");

/** A listing's text as it was before XML escaped it. */
const unescapeXml = (text: string): string =>
  text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");

/** Stores bundle files and signed manifests as JSON objects, under the same keys as memory. */
export function createR2BundleStore(config: R2Config): BundleStore {
  const bucket = createR2Bucket(config);
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const getText = async (key: string) => {
    const bytes = await bucket.get(key);
    return bytes === undefined ? undefined : decoder.decode(bytes);
  };
  return {
    put: (workspaceId, sha256, body) =>
      bucket.put(bundleObjectKey(workspaceId, sha256), body, "application/json"),
    get: (workspaceId, sha256) => getText(bundleObjectKey(workspaceId, sha256)),
    putManifest: (workspaceId, version, body) =>
      bucket.put(manifestObjectKey(workspaceId, version), body, "application/json"),
    getManifest: (workspaceId, version) => getText(manifestObjectKey(workspaceId, version)),
    removeAll: (workspaceId) => removeAllUnder(bucket, workspaceId),
  };
}

/** Names the operation and R2's error code, never the credentials or the object's content. */
async function r2Error(method: string, key: string, response: Response): Promise<Error> {
  const text = await response.text().catch(() => "");
  const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1] ?? "unknown";
  return new Error(`R2 ${method} ${key} failed: ${response.status} ${code}`);
}
