import { createHash, timingSafeEqual } from "node:crypto";
import { OpenAPIHono } from "@hono/zod-openapi";
import { captureException } from "@sentry/node";
import {
  getRenderHealth,
  isSendKey,
  readKeyText,
  getRenderReadiness,
  postRender,
  type RenderErrorCode,
  type RenderResult,
} from "@livery/contract";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import type { RenderedEmail } from "liverymail";
import { RenderServerError, renderFailure } from "./errors.ts";
import { createRateLimiter, type RateLimit } from "./rate-limit.ts";
import { createSdkPool, type Refusal } from "./sdks.ts";

interface CommonConfig {
  /** The Livery API's URL. Defaults to Livery's hosted API. */
  apiUrl?: string;
  /** The Ed25519 keys bundles must be signed with. Defaults to Livery's own. */
  publicKeys?: Readonly<Record<string, string>>;
  /** How the SDKs reach Livery. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** The largest request body accepted, in bytes (default 1 MiB). */
  maxBodyBytes?: number;
  /** Where each access log entry goes. Defaults to one JSON line on stdout. */
  log?: (entry: LogEntry) => void;
  /** The clock, in milliseconds, for rate limits (default: monotonic, `performance.now`). */
  now?: () => number;
}

/**
 * Livery's own Render server: many send keys, nothing on disk, a rate limit per key's scope (a
 * Workspace key's Workspace, an Account key's Account).
 */
export interface HostedConfig extends CommonConfig {
  mode: "hosted";
  /** How many Workspaces' SDKs stay in memory, once Livery accepted their keys (default 500). */
  maxWorkspaces?: number;
  /**
   * Each scope's token bucket, all its send keys together (default 50 a second, bursts of 100):
   * a Workspace key's Workspace, or an Account key's Account, every Workspace it names together.
   */
  rateLimit?: Partial<RateLimit>;
  /**
   * The token bucket for making SDKs, for keys not in memory yet, shared by every caller
   * (default 10 a second, bursts of 50): invented keys can't keep the server fetching for them.
   */
  newKeyRateLimit?: Partial<RateLimit>;
}

/** Next to a customer's app: one send key, and a disk cache that outlives a Livery outage. */
export interface SelfHostedConfig extends CommonConfig {
  mode: "self-hosted";
  /** The one send key this server renders with; requests must carry it. */
  sdkKey: string;
  /**
   * With an Account send key: the Workspace (ID or slug) a request that names none renders for,
   * and the one `/readyz` and the disk cache start with. A request's own `workspace` wins.
   */
  workspace?: string;
  /** Where the last good bundle is kept (default: the SDK's), or false for none. */
  cacheDir?: string | false;
}

export type RenderServerConfig = HostedConfig | SelfHostedConfig;

/**
 * What the server logs: metadata only, never the data, the rendered email or an SDK key
 * (docs/adr/0041). Hosted, recipient data passes through memory and nowhere else.
 */
export type LogEntry = AccessLogEntry | PollFailedEntry;

/** One request. */
export interface AccessLogEntry {
  type: "request";
  method: string;
  path: string;
  status: number;
  durationMs: number;
  /**
   * The Workspace the request names (`workspace`, as given), or else the scope ID in the send
   * key: a Workspace key's Workspace, or an Account key's Account.
   */
  workspace?: string;
  template?: string;
  /** The Version that rendered. */
  version?: number;
  /** The error code, when the request failed. */
  code?: RenderErrorCode;
}

/** An SDK's poll failed; it keeps its last good bundle, if it has one. */
export interface PollFailedEntry {
  type: "poll_failed";
  workspace: string | undefined;
  /** The SDK's reason, such as Livery being unreachable or refusing the key. */
  message: string;
}

/** What a request's access log entry learns as it goes. */
type RequestFacts = Pick<AccessLogEntry, "workspace" | "template" | "version" | "code">;

type Env = { Variables: { facts: RequestFacts; sdkKey: string } };

export interface RenderServer {
  /** Answers one request; hand it to `serve()` from `@hono/node-server`. */
  readonly fetch: (request: Request) => Promise<Response>;
  /** Stops every SDK's polling. */
  readonly close: () => void;
}

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;
const DEFAULT_RATE_LIMIT: RateLimit = { perSecond: 50, burst: 100 };
const DEFAULT_NEW_KEY_RATE_LIMIT: RateLimit = { perSecond: 10, burst: 50 };
/** Hosted: SDKs kept for keys Livery hasn't answered yet, apart from the accepted ones. */
const PENDING_SDKS = 50;
/** Hosted: how long a key Livery refused gets 401 without Livery being asked again. */
const REFUSED_FOR_MS = 60_000;

export function createRenderServer(config: RenderServerConfig): RenderServer {
  const log = config.log ?? ((entry: LogEntry) => console.log(JSON.stringify(entry)));
  const now = config.now ?? (() => performance.now());
  const sdks = createSdkPool({
    apiUrl: config.apiUrl,
    publicKeys: config.publicKeys,
    fetch: config.fetch ?? globalThis.fetch,
    // Hosted, no bundle or recipient data is ever at rest (docs/adr/0041).
    cacheDir: config.mode === "hosted" ? false : config.cacheDir,
    capacity: config.mode === "hosted" ? (config.maxWorkspaces ?? 500) : 2,
    ...(config.mode === "hosted" && {
      probation: { capacity: PENDING_SDKS, refusedForMs: REFUSED_FOR_MS, now },
    }),
    onPollError: (key, workspace, error) =>
      log({
        type: "poll_failed",
        workspace: workspace ?? readKeyText(key)?.scopeId,
        message: error.message,
      }),
  });
  const authenticate = config.mode === "hosted" ? anySdkKey : onlyKey(config.sdkKey);
  // Hosted only: self-hosted, the one key is the customer's own.
  const limit = { ...DEFAULT_RATE_LIMIT, ...(config.mode === "hosted" && config.rateLimit) };
  const limiter = config.mode === "hosted" ? createRateLimiter(limit, now) : undefined;
  const newKeyLimit = {
    ...DEFAULT_NEW_KEY_RATE_LIMIT,
    ...(config.mode === "hosted" && config.newKeyRateLimit),
  };
  const newKeys = config.mode === "hosted" ? createRateLimiter(newKeyLimit, now) : undefined;

  const app = new OpenAPIHono<Env>({
    defaultHook: (result) => {
      if (!result.success) {
        const [issue] = result.error.issues;
        const field = issue?.path.join(".");
        throw new RenderServerError(
          "invalid_data",
          field ? `${field}: ${issue?.message}` : (issue?.message ?? "Invalid request body"),
          { status: 400 },
        );
      }
    },
  });

  app.use(async (c, next) => {
    const started = performance.now();
    c.set("facts", {});
    await next();
    log({
      type: "request",
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Math.round(performance.now() - started),
      ...c.get("facts"),
    });
  });

  app.openapi(getRenderHealth, (c) => c.json({ ok: true as const }, 200));
  // Self-hosted, the one SDK starts polling (or loads its disk cache) with the server.
  const ownWorkspace = config.mode === "self-hosted" ? config.workspace : undefined;
  const own =
    config.mode === "self-hosted" ? sdks.get(config.sdkKey, ownWorkspace, false) : undefined;
  app.openapi(getRenderReadiness, (c) => {
    if (!own) return c.json({ ready: true }, 200);
    const version = own.livery.loadedVersion() ?? null;
    // A key Livery refused renders nothing (401), whatever bundle the SDK still holds.
    const ready = version !== null && own.refusal() === undefined;
    return c.json({ ready, version }, ready ? 200 : 503);
  });

  // Before the body is read: an unauthenticated, limited or oversized request costs nothing more.
  // The Workspace a request names is in the body, so the bucket is the key's scope: a Workspace
  // key's Workspace, or an Account key's Account (every Workspace it names together).
  app.use(postRender.path, async (c, next) => {
    const key = authenticate(c.req.header("authorization"));
    const scope = readKeyText(key)!.scopeId;
    c.set("sdkKey", key);
    c.get("facts").workspace = scope;
    // By scope, not by key: a fresh key per request gets no fresh bucket.
    const retryAfter = limiter?.take(scope);
    if (retryAfter !== undefined) {
      throw new RenderServerError(
        "rate_limited",
        `This send key's Workspace (or Account, for an Account key) is limited to ${limit.perSecond} requests a second (bursts of ${limit.burst}). Retry after ${retryAfter} s.`,
        { headers: { "Retry-After": String(retryAfter) } },
      );
    }
    await next();
  });
  app.use(
    postRender.path,
    bodyLimit({
      maxSize: config.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES,
      onError: () => {
        throw new RenderServerError(
          "payload_too_large",
          `The body is over ${config.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES} bytes.`,
        );
      },
    }),
  );

  app.openapi(postRender, async (c) => {
    const input = c.req.valid("json");
    const facts = c.get("facts");
    facts.template = input.template;
    const key = c.get("sdkKey");
    const workspace = input.workspace ?? ownWorkspace;
    if (workspace !== undefined) facts.workspace = workspace;
    const refusedLately = sdks.refusedLately(key, workspace);
    if (refusedLately) throw refusedByLivery(refusedLately);
    // A key and Workspace with no SDK yet makes one, which fetches from Livery: those are
    // limited for everyone.
    const newKeyWait = sdks.has(key, workspace) ? undefined : newKeys?.take("new");
    if (newKeyWait !== undefined) {
      throw new RenderServerError(
        "rate_limited",
        `Too many new send keys or Workspaces at once: this server starts at most ${newKeyLimit.perSecond} SDKs a second for ones it hasn't seen. Retry after ${newKeyWait} s.`,
        { headers: { "Retry-After": String(newKeyWait) } },
      );
    }
    const sdk = sdks.get(key, workspace, input.strict ?? false);
    const refusal = sdk.refusal();
    if (refusal) throw refusedByLivery(refusal);
    const { workspace: _named, strict: _strict, ...render } = input;
    const email = await sdk.livery.render(render).catch((error: unknown) => {
      // A key Livery refused leaves the SDK with no bundle; say why rather than `no_bundle`.
      const refused = sdk.refusal();
      throw refused ? refusedByLivery(refused) : renderFailure(error);
    });
    facts.version = email.version;
    return c.json(asResult(email), 200);
  });

  app.openAPIRegistry.registerComponent("securitySchemes", "sdkKey", {
    type: "http",
    scheme: "bearer",
    description:
      "A send key (lv_live_send_…, or lv_sdk_… from before v3) from the Keys page of the Livery editor: a Workspace's, or an Account's with `workspace` naming the Workspace. It only reads published bundles. A self-hosted Render server accepts only the key it was started with.",
  });
  app.doc31("/openapi.json", {
    openapi: "3.1.0",
    info: {
      title: "Livery Render API",
      version: "1.0.0",
      description:
        "Renders a Workspace's published Livery Template in a locale with the recipient's data, as the Node SDK's `render()` does, for platforms that don't run Node. Livery hosts it, and the same server runs next to your app (self-hosted) so recipient data never leaves your network.",
    },
  });

  app.notFound(() => {
    throw new RenderServerError("not_found", "No such route.");
  });
  app.onError((error, c) => {
    // Hono's own refusal of a body that isn't JSON.
    const failure =
      error instanceof HTTPException && error.status === 400
        ? new RenderServerError("invalid_data", error.message, { status: 400 })
        : renderFailure(error);
    if (failure.code === "internal") {
      // The error only: Sentry is set up to drop request data (sentry.ts, ADR 0019).
      console.error(error);
      captureException(error);
    }
    c.get("facts").code = failure.code;
    return c.json(failure.body, failure.status as 500, failure.headers);
  });

  return {
    fetch: async (request) => app.fetch(request),
    close: () => sdks.close(),
  };
}

/**
 * The bearer send key, refused unless it's one in form (`lv_<mode>_send_<workspace>_<secret>` or
 * `lv_sdk_…`, at most MAX_SEND_KEY_LENGTH characters).
 */
function anySdkKey(header: string | undefined): string {
  const key = /^Bearer\s+(\S+)$/i.exec(header ?? "")?.[1];
  if (!key) {
    throw new RenderServerError(
      "unauthorized",
      "Send your send key (lv_live_send_…) as `Authorization: Bearer <key>`.",
    );
  }
  if (!isSendKey(key)) {
    throw new RenderServerError(
      "unauthorized",
      "This isn't a send key. Use one (lv_live_send_…) from the Keys page of the Livery editor.",
    );
  }
  return key;
}

/** Self-hosted: only the server's own SDK key, compared in constant time. */
function onlyKey(sdkKey: string): (header: string | undefined) => string {
  const expected = createHash("sha256").update(sdkKey).digest();
  return (header) => {
    const key = anySdkKey(header);
    if (!timingSafeEqual(createHash("sha256").update(key).digest(), expected)) {
      throw new RenderServerError(
        "unauthorized",
        "This server renders with one SDK key, and this isn't it.",
      );
    }
    return key;
  };
}

/**
 * Livery's refusal as the caller's error. Livery checks the Workspace a request names against
 * the key (the key's text doesn't say whether it's an Account's or a Workspace's): an Account
 * key naming none is `workspace_required`, a Workspace key naming another Workspace is
 * `workspace_mismatch`, and anything else refused (revoked, never valid, a Workspace its Account
 * doesn't have) is `unauthorized`.
 */
function refusedByLivery(refusal: Refusal): RenderServerError {
  if (refusal.code === "workspace_required") {
    return new RenderServerError(
      "workspace_required",
      "This is an Account send key: name the Workspace to render for with `workspace` (its ID or slug).",
    );
  }
  if (refusal.code === "workspace_mismatch") {
    return new RenderServerError(
      "workspace_mismatch",
      "This send key is a Workspace's own, and `workspace` names another Workspace. Leave `workspace` out, or name this key's Workspace.",
    );
  }
  if (refusal.code === "workspace_not_in_account" && refusal.message) {
    return new RenderServerError("unauthorized", refusal.message);
  }
  return new RenderServerError(
    "unauthorized",
    "Livery refused this send key; it may have been revoked. Create one on the Keys page of the Livery editor.",
  );
}

/** The SDK's result as JSON. */
function asResult(email: RenderedEmail): RenderResult {
  return email;
}
