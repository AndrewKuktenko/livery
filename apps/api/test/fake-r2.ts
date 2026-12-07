/**
 * A fake Cloudflare R2 bucket behind its S3-compatible API, reached through an injected
 * `fetch`: no network. It speaks path-style URLs (`<endpoint>/<bucket>/<key>`), answers like R2
 * (404 `NoSuchKey` XML for a missing object), and refuses any request not signed with SigV4 for
 * region `auto`, service `s3` and the bucket's credentials, as R2 does.
 */
import { createHash } from "node:crypto";
import { AwsV4Signer } from "aws4fetch";

export const FAKE_R2 = {
  endpoint: "https://0123456789abcdef.r2.cloudflarestorage.com",
  bucket: "livery-test",
  accessKeyId: "fake-key-id",
  secretAccessKey: "fake-secret",
} as const;

export interface FakeR2 {
  fetch: typeof fetch;
  /** Stored objects by key (without the bucket), as raw bytes. */
  objects: Map<string, { body: Uint8Array; contentType: string | null }>;
  requests: { method: string; key: string }[];
  /** The next request fails with this status (an R2 outage or a revoked token). */
  failNext(status: number): void;
}

/**
 * `pageSize` is how many keys one page of a listing holds (R2's is 1,000): a small one makes a
 * short listing take several requests.
 */
export function createFakeR2({ pageSize = 1000 }: { pageSize?: number } = {}): FakeR2 {
  const objects: FakeR2["objects"] = new Map();
  const requests: FakeR2["requests"] = [];
  let failure: number | undefined;

  /** ListObjectsV2: the keys under `prefix` in order, a page at a time, as XML. */
  function listing(query: URLSearchParams): Response {
    const prefix = query.get("prefix") ?? "";
    const keys = [...objects.keys()].filter((key) => key.startsWith(prefix)).toSorted();
    const from = Number(query.get("continuation-token") ?? "0");
    const page = keys.slice(from, from + pageSize);
    const more = from + pageSize < keys.length;
    const xml =
      `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${FAKE_R2.bucket}</Name>` +
      `<Prefix>${prefix}</Prefix><KeyCount>${String(page.length)}</KeyCount>` +
      `<IsTruncated>${String(more)}</IsTruncated>` +
      (more ? `<NextContinuationToken>${String(from + pageSize)}</NextContinuationToken>` : "") +
      page.map((key) => `<Contents><Key>${key}</Key></Contents>`).join("") +
      `</ListBucketResult>`;
    return new Response(xml, { status: 200, headers: { "content-type": "application/xml" } });
  }

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const prefix = `/${FAKE_R2.bucket}/`;
    const listed = url.pathname === `/${FAKE_R2.bucket}` && url.searchParams.has("list-type");
    if (url.origin !== FAKE_R2.endpoint || !(listed || url.pathname.startsWith(prefix))) {
      return s3Error(404, "NoSuchBucket");
    }
    const key = listed ? "" : decodeURIComponent(url.pathname.slice(prefix.length));
    const body = new Uint8Array(await request.arrayBuffer());
    requests.push({ method: request.method, key });

    if (!(await signedForBucket(request, body))) return s3Error(403, "SignatureDoesNotMatch");
    if (failure !== undefined) {
      const status = failure;
      failure = undefined;
      return s3Error(status, "InternalError");
    }

    if (listed)
      return request.method === "GET"
        ? listing(url.searchParams)
        : s3Error(405, "MethodNotAllowed");
    // Deleting answers 204 whether or not the object was there, as S3 does.
    if (request.method === "DELETE") {
      objects.delete(key);
      return new Response(null, { status: 204 });
    }
    if (request.method === "PUT") {
      objects.set(key, { body, contentType: request.headers.get("content-type") });
      return new Response(null, { status: 200, headers: { etag: `"${sha256(body)}"` } });
    }
    if (request.method === "GET") {
      const object = objects.get(key);
      if (!object) return s3Error(404, "NoSuchKey");
      return new Response(object.body, {
        status: 200,
        headers: { "content-type": object.contentType ?? "application/octet-stream" },
      });
    }
    return s3Error(501, "NotImplemented");
  }

  return {
    fetch: (input, init) => handle(new Request(input, init)),
    objects,
    requests,
    failNext(status) {
      failure = status;
    },
  };
}

/**
 * Checks the credential scope and payload hash independently, then re-derives the signature
 * from the bucket's secret, so a request signed with the wrong secret, region or service, or
 * altered after signing, is refused.
 */
async function signedForBucket(request: Request, body: Uint8Array): Promise<boolean> {
  const authorization = request.headers.get("authorization") ?? "";
  const datetime = request.headers.get("x-amz-date") ?? "";
  const scope = `Credential=${FAKE_R2.accessKeyId}/${datetime.slice(0, 8)}/auto/s3/aws4_request`;
  if (!authorization.startsWith(`AWS4-HMAC-SHA256 ${scope}`)) return false;

  const payloadHash = request.headers.get("x-amz-content-sha256");
  if (payloadHash !== sha256(body)) return false;

  const signedHeaders = /SignedHeaders=([^,]+)/.exec(authorization)?.[1]?.split(";") ?? [];
  const headers = new Headers();
  for (const name of signedHeaders) {
    if (name !== "host") headers.set(name, request.headers.get(name) ?? "");
  }
  const expected = await new AwsV4Signer({
    method: request.method,
    url: request.url,
    headers,
    body: body.byteLength > 0 ? body : null,
    accessKeyId: FAKE_R2.accessKeyId,
    secretAccessKey: FAKE_R2.secretAccessKey,
    service: "s3",
    region: "auto",
    datetime,
    allHeaders: true,
  }).authHeader();
  return expected === authorization;
}

function sha256(body: Uint8Array): string {
  return createHash("sha256").update(body).digest("hex");
}

function s3Error(status: number, code: string): Response {
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`,
    { status, headers: { "content-type": "application/xml" } },
  );
}
