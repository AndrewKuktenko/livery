import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OpenAPIHono } from "@hono/zod-openapi";
import {
  BUNDLE_FORMAT,
  apiKeyPrefix,
  getBundleFile,
  getBundleManifest,
  manifestSigningPayload,
  postAlerts,
  type AlertEvent,
  type Bundle,
  type BundleEmail,
  type BundleManifest,
  type BundleTemplate,
} from "@livery/contract";
import { createLivery, type LiveOptions, type Livery, type LiveryOptions } from "liverymail";

/**
 * Seam 2 harness: a tiny in-memory bundle server built from the contract's routes, signing
 * manifests the way the API does. Inject `server.fetch` into the SDK; no port, no network.
 *
 * It serves one Account with two Workspaces: `workspace` (whose own send key is `apiKey`) and
 * `otherWorkspace`. Its Account send key (`accountKey`) names one of them on every call with
 * `?workspace=` (an ID or slug), as the API asks.
 */
export interface FakeBundleServer {
  readonly baseUrl: string;
  /** The Workspace this server publishes for unless told otherwise. */
  readonly workspace: string;
  /** That Workspace's slug. */
  readonly slug: string;
  /** The Account's other Workspace, and its slug. */
  readonly otherWorkspace: string;
  readonly otherSlug: string;
  /** A live send key of `workspace`'s own. */
  readonly apiKey: string;
  /** A live send key of the Account, for either Workspace. */
  readonly accountKey: string;
  readonly fetch: typeof fetch;
  /** Every request the SDK made, in order. */
  readonly requests: Request[];
  /** The key this server signs with, in the SDK's `publicKeys` format. */
  readonly publicKeys: Record<string, string>;
  /**
   * Publishes a bundle, in `workspace` unless `to` names the other one. `tamper` publishes it
   * with a broken signature chain instead.
   */
  publish(bundle: Bundle, options?: { tamper?: Tampering; to?: string }): void;
  /** From now on every request fails, as if Livery were unreachable. */
  goOffline(): void;
  /**
   * While true, every request is accepted but never answered, as if Livery were stuck. A hung
   * request settles only when the SDK aborts it.
   */
  hang(hanging: boolean): void;
  /** Every alert batch accepted, validated against the contract's strict `AlertBatch`. */
  readonly alertBatches: AlertEvent[][];
  /** While true, alert posts get a 503 (bundles are still served). */
  failAlerts(fail: boolean): void;
}

export type Tampering =
  /** The manifest carries no signature. */
  | "unsigned"
  /** Signed by a key the SDK doesn't trust, under the trusted key's ID. */
  | "forged-signature"
  /** The manifest is genuine, but the bundle file was swapped after signing. */
  | "swapped-file"
  /** Genuinely signed, but for another Workspace: a replay from someone else's bucket. */
  | "other-workspace";

const KEY_ID = "test-2026-11";

/** `slug`: what `workspace` is called, for a test whose callers name it (default `maple-court`). */
export function createFakeBundleServer({ slug = "maple-court" } = {}): FakeBundleServer {
  const baseUrl = "https://api.livery.test";
  const workspace = randomUUID();
  const otherWorkspace = randomUUID();
  const slugs = new Map([
    [workspace, slug],
    [otherWorkspace, "harbor-lodge"],
  ]);
  const apiKey = `${apiKeyPrefix({ mode: "live", kind: "send" }, workspace)}test`;
  const accountKey = `${apiKeyPrefix({ mode: "live", kind: "send" }, randomUUID())}test`;
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const forger = generateKeyPairSync("ed25519").privateKey;
  const files = new Map<string, string>();
  const requests: Request[] = [];
  const published = new Map<string, BundleManifest>();
  let offline = false;
  let hanging = false;
  const alertBatches: AlertEvent[][] = [];
  let alertsFailing = false;

  const app = new OpenAPIHono<{ Variables: { workspace: string } }>();
  // Which Workspace the call is for: the Workspace key's own, or the one an Account key names.
  app.use(async (c, next) => {
    const named = c.req.query("workspace");
    const key = c.req.header("authorization")?.replace(/^Bearer /, "");
    if (key === accountKey) {
      if (!named) {
        const message = "This is an Account key: name the Workspace with ?workspace=";
        return c.json({ error: { code: "workspace_required", message } }, 400);
      }
      const found = [...slugs].find(([id, known]) => named === id || named === known)?.[0];
      if (!found) {
        const message = `No Workspace "${named}" in this key's Account`;
        return c.json({ error: { code: "workspace_not_in_account", message } }, 403);
      }
      c.set("workspace", found);
    } else {
      // A Workspace key may name its own Workspace, by ID or slug, and no other.
      if (named && named !== workspace && named !== slugs.get(workspace)) {
        const message = `This key is Workspace ${workspace}'s, not "${named}"'s`;
        return c.json({ error: { code: "workspace_mismatch", message } }, 403);
      }
      c.set("workspace", workspace);
    }
    await next();
    return undefined;
  });
  app.openapi(getBundleManifest, (c) => {
    const current = published.get(c.get("workspace"));
    if (!current)
      return c.json({ error: { code: "not_found", message: "Nothing published" } }, 404);
    const etag = `"${current.sha256}"`;
    if (c.req.valid("header")["if-none-match"] === etag) return c.body(null, 304);
    c.header("ETag", etag);
    return c.json(current, 200);
  });
  app.openapi(getBundleFile, (c) => {
    const file = files.get(c.req.valid("param").sha256);
    if (file === undefined)
      return c.json({ error: { code: "not_found", message: "No file" } }, 404);
    return c.json(JSON.parse(file) as Bundle, 200);
  });
  app.use("/v1/alerts", async (c, next) => {
    if (alertsFailing) return c.body(null, 503);
    await next();
    return undefined;
  });
  app.openapi(postAlerts, (c) => {
    alertBatches.push(c.req.valid("json").events);
    return c.body(null, 202);
  });

  return {
    alertBatches,
    failAlerts(fail) {
      alertsFailing = fail;
    },
    baseUrl,
    workspace,
    slug: slugs.get(workspace)!,
    otherWorkspace,
    otherSlug: slugs.get(otherWorkspace)!,
    apiKey,
    accountKey,
    requests,
    publicKeys: { [KEY_ID]: publicKey.export({ format: "jwk" }).x! },
    fetch: async (input, init) => {
      const request = new Request(input, init);
      requests.push(request.clone());
      if (offline) throw new TypeError("fetch failed");
      if (hanging) return neverAnswered(init?.signal);
      return app.fetch(request);
    },
    publish(bundle, options = {}) {
      const file = JSON.stringify(bundle);
      const sha256 = createHash("sha256").update(file).digest("hex");
      const unsigned: Omit<BundleManifest, "keyId" | "signature"> = {
        format: BUNDLE_FORMAT,
        version: bundle.version,
        sha256,
        workspace: options.tamper === "other-workspace" ? randomUUID() : (options.to ?? workspace),
      };
      const signer = options.tamper === "forged-signature" ? forger : privateKey;
      const signature =
        options.tamper === "unsigned"
          ? ""
          : sign(null, manifestSigningPayload(unsigned), signer).toString("base64url");
      files.set(
        sha256,
        options.tamper === "swapped-file"
          ? JSON.stringify({ ...bundle, default: { theme: {}, templates: {} } })
          : file,
      );
      published.set(options.to ?? workspace, { ...unsigned, keyId: KEY_ID, signature });
    },
    goOffline() {
      offline = true;
    },
    hang(value) {
      hanging = value;
    },
  };
}

/** A response that never comes; rejects as `fetch` does once `signal` aborts. */
function neverAnswered(signal: AbortSignal | null | undefined): Promise<Response> {
  return new Promise((_, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

/** A bundle email for tests: the plain text is empty unless the test cares about it. */
export type TestEmail = Omit<BundleEmail, "text"> & { text?: string };

/**
 * A bundle with one entry per Template. Pass a single email for an en-US-only Template, or
 * `{ locales: { "en-US": ..., fr: ... } }` for several locales. `theme` is the resolved Theme.
 */
export function makeBundle(
  version: number,
  templates: Record<string, TestEmail | { locales: Record<string, TestEmail> }>,
  theme: Record<string, string> = {},
): Bundle {
  const withText = (email: TestEmail): BundleEmail => ({ text: "", ...email });
  const entries = Object.fromEntries(
    Object.entries(templates).map(([key, email]): [string, BundleTemplate] => [
      key,
      "locales" in email
        ? {
            locales: Object.fromEntries(
              Object.entries(email.locales).map(([locale, e]) => [locale, withText(e)]),
            ),
          }
        : { locales: { "en-US": withText(email) } },
    ]),
  );
  return {
    format: BUNDLE_FORMAT,
    version,
    default: { theme, templates: entries },
  };
}

/** A bundle with one `welcome` Template whose subject names the Version. */
export function welcomeBundle(version: number): Bundle {
  return makeBundle(version, {
    welcome: { subject: `Welcome (v${version})`, html: "<p>Hi {{ name }}</p>" },
  });
}

/** A fresh, empty directory for one test's disk cache. */
export function tempCacheDir(): string {
  return mkdtempSync(join(tmpdir(), "liverymail-test-"));
}

const running: Livery[] = [];

/** `createLivery()`, remembered so `closeStartedLiveries()` stops its polling after the test. */
export function startLivery(options: LiveryOptions): Livery {
  const livery = createLivery(options);
  running.push(livery);
  return livery;
}

/** Closes every SDK `startLivery()` made. Register with `afterEach`. */
export function closeStartedLiveries(): void {
  for (const livery of running.splice(0)) livery.close();
}

/** SDK options that talk to `server` and trust its key. */
export function sdkOptions(
  server: FakeBundleServer,
  overrides: Partial<LiveOptions> = {},
): LiveOptions {
  return {
    apiKey: server.apiKey,
    baseUrl: server.baseUrl,
    fetch: server.fetch,
    publicKeys: server.publicKeys,
    cacheDir: false,
    ...overrides,
  };
}
