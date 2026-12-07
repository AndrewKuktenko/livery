import { readFileSync } from "node:fs";
import type { BundleSnapshot } from "@livery/contract/bundle-types";
import { HOSTED_API_URL, readKeyText } from "@livery/contract/api-key";
import {
  loadBundle,
  renderEmail,
  type LoadedBundle,
  type RenderedEmail as EngineEmail,
  type RenderInput as EngineInput,
} from "@livery/render";
import { batchAlerts, errorClass, noAlerts, type AlertBatcher } from "./alerts.ts";
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  fetchBundleFile,
  fetchManifest,
  postAlerts,
  type BundleSource,
} from "./bundle-source.ts";
import { defaultCacheDir, noDiskCache, openDiskCache, type DiskCache } from "./disk-cache.ts";
import { NoBundleError, type LiveryErrorEvent } from "./errors.ts";
import type { SendAdapter, SendInputFor, SendResult } from "./send.ts";
import type { RenderInputFor, TemplateKey } from "./template.ts";
import {
  BundleRejectedError,
  LIVERY_PUBLIC_KEYS,
  openSnapshot,
  trustedKeys,
  type TrustedKeys,
} from "./verify.ts";

interface CommonOptions {
  /**
   * The Ed25519 public keys (key ID → raw key, base64url) whose signatures this SDK accepts.
   * Defaults to Livery's own keys; set it only for a self-hosted or local Livery API (the dev
   * API prints its `publicKeys` on start). `createLivery` throws for a value that isn't a key.
   */
  publicKeys?: Readonly<Record<string, string>>;
  /** Delivers what `send()` renders, such as `smtpAdapter()` from `@liverymail/send-smtp`. */
  adapter?: SendAdapter;
  /**
   * For CI and staging: render the way publish checks do. A variable the data lacks throws
   * (except one only tested with `if`/`unless` or given a `default`), and a `locale` that isn't
   * a locale tag throws a `RangeError`. `send()` throws for
   * these and for a missing bundle (`NoBundleError`) instead of resolving with a render
   * failure; delivery failures stay results.
   *
   * Off by default, so production always sends something: a missing variable renders blank,
   * and an unknown locale is reported on the result. In both modes `render()` throws when the
   * email can't render at all: no bundle (`NoBundleError`), an unknown Template
   * (`MissingEntryError`), or a Liquid error or render limit.
   */
  strict?: boolean;
  /**
   * Told about failures the SDK otherwise absorbs: a failed or rejected poll (the last good
   * bundle stays in use), and a `send()` that couldn't render and resolved with a failure. Not
   * called when `render()` throws, since the caller gets the error. Never given recipient data. Errors thrown by the hook are ignored.
   */
  onError?: (error: Error, event: LiveryErrorEvent) => void;
}

/** Fetch published bundles from Livery and keep them up to date. */
export interface LiveOptions extends CommonOptions {
  /**
   * A send key (`lv_live_send_…` or `lv_test_send_…`; older ones read `lv_sdk_…`), from the Keys
   * page of the Livery editor, such as `process.env.LIVERY_SEND_KEY`. It only reads published
   * bundles. `createLivery` throws for an empty key and for a developer key
   * (`lv_live_developer_…`, or `lv_cli_…`), which can write drafts and doesn't belong in an app.
   */
  apiKey: string;
  /**
   * The Workspace to render for, by its ID or slug: needed with an Account send key, which works
   * for every Workspace of its Account. A Workspace's own key needs none. Named by ID, only
   * bundles signed for that Workspace are accepted; by slug, the first bundle accepted fixes the
   * Workspace, and every later one must be signed for it.
   */
  workspace?: string;
  /**
   * The Livery API's URL. Defaults to Livery's hosted API. A path is kept, so
   * `https://example.com/livery` calls `https://example.com/livery/v1/bundle`.
   */
  baseUrl?: string;
  /** Inject a custom `fetch` for proxies, tests or unusual runtimes. Defaults to the global. */
  fetch?: typeof fetch;
  /**
   * How long each request to Livery may take, in milliseconds, before it's abandoned. Defaults
   * to 10 seconds. With no bundle loaded yet (a cold start with no disk cache), `render()` and
   * `send()` wait on the first poll, so this bounds how long they can wait.
   */
  requestTimeoutMs?: number;
  /**
   * Where to keep the last good bundle, so a restart while Livery is down still renders.
   * Defaults to `liverymail-<uid>` in the OS temp directory, created so only this user can
   * open it. A directory owned by another user, or that others can write to, is never used.
   * `false` turns the disk cache off.
   */
  cacheDir?: string | false;
  /** Only in snapshot mode, which never fetches: pass `snapshot` without `apiKey`. */
  snapshot?: never;
}

/** Render from a `livery snapshot` file only: no network, no polling. For CI and offline use. */
export interface SnapshotOptions extends CommonOptions {
  /** Path to the file `livery snapshot` wrote. */
  snapshot: string;
  /** Ignored in snapshot mode; nothing is ever fetched. */
  fetch?: typeof fetch;
  /** Not in snapshot mode: nothing is fetched, so there's no key to send. */
  apiKey?: never;
  /** Not in snapshot mode: nothing is fetched. */
  baseUrl?: never;
  /** Not in snapshot mode: nothing is fetched. */
  requestTimeoutMs?: never;
  /** Not in snapshot mode: the snapshot file is the bundle. */
  cacheDir?: never;
  /** Not in snapshot mode: the snapshot file names its Workspace. */
  workspace?: never;
}

export type LiveryOptions = LiveOptions | SnapshotOptions;

/**
 * A Livery SDK. `Templates` is optional: `Livery<typeof templates>` (from
 * `import type * as templates from "./livery.templates.ts"`) types each Template's `data`.
 */
export interface Livery<Templates = never> {
  /**
   * Renders a Template of this SDK's Workspace in this process, in the recipient's `locale`
   * (default en-US). A locale with no Slot
   * values falls back along its chain, such as `fr-CA` → `fr` → `en-US`; `locale` in the result
   * says which one rendered, and `unknownLocale` names a `locale` that isn't a locale tag.
   * `version` is the Version that rendered. Hand the result to any sender.
   *
   * Rejects with `NoBundleError` when no bundle could be loaded, with `MissingEntryError` for a
   * Template the published Version doesn't have, and with the email's own error when it fails
   * to render. `strict` mode adds the errors it describes.
   */
  render<K extends TemplateKey<Templates>>(
    input: RenderInputFor<Templates, K>,
  ): Promise<RenderedEmail>;
  /**
   * Renders as `render()` does, then delivers through the configured adapter. Never throws:
   * failures resolve as `{ ok: false, stage }`. In `strict` mode it throws instead when
   * rendering fails or meets an unknown locale.
   */
  send<K extends TemplateKey<Templates>>(input: SendInputFor<Templates, K>): Promise<SendResult>;
  /**
   * The published Version this SDK renders, or undefined while no bundle is loaded (before the
   * first poll succeeds, with no usable disk cache). For readiness checks.
   */
  loadedVersion(): number | undefined;
  /** Stops background polling and posts any pending alerts. */
  close(): void;
}

/** What `render()` returns. */
export interface RenderedEmail extends EngineEmail {
  /**
   * The `locale` asked for, present only when it isn't a locale tag (such as `french`), so
   * en-US rendered. `strict` mode throws instead.
   */
  unknownLocale?: string;
}

/** Where `render()` gets its bundle: live polling, or a snapshot file. */
interface BundleProvider {
  current(): Promise<LoadedBundle>;
  /** The bundle already loaded, without waiting on a poll. */
  loaded(): LoadedBundle | undefined;
  close(): void;
}

/** About every 60 seconds, give or take 10%, so a fleet of SDKs doesn't poll in lockstep. */
const POLL_INTERVAL_MS = 60_000;
const POLL_JITTER = 0.1;

function nextPollDelay(): number {
  return POLL_INTERVAL_MS * (1 - POLL_JITTER + Math.random() * 2 * POLL_JITTER);
}

/**
 * Creates an SDK. Pass your Template definitions' type to have `render()` and `send()` check
 * each payload against its Template's schema at compile time; nothing changes at runtime:
 *
 * @example
 * ```ts
 * import type * as templates from "./livery.templates.ts";
 * const livery = createLivery<typeof templates>({ apiKey: process.env.LIVERY_SEND_KEY! });
 * ```
 */
export function createLivery<Templates = never>(options: LiveryOptions): Livery<Templates> {
  const keys = trustedKeys(options.publicKeys ?? LIVERY_PUBLIC_KEYS);
  const report = (error: unknown, event: LiveryErrorEvent) => {
    try {
      options.onError?.(asError(error), event);
    } catch {
      // A broken hook must not break sending.
    }
  };
  let provider: BundleProvider;
  let alerts: AlertBatcher;
  if (isSnapshot(options)) {
    provider = fromSnapshot(options.snapshot, keys);
    alerts = noAlerts;
  } else {
    const source: BundleSource = {
      apiKey: sendKey(options.apiKey),
      workspace: options.workspace,
      baseUrl: apiBaseUrl(options.baseUrl ?? HOSTED_API_URL),
      fetch: options.fetch ?? globalThis.fetch,
      timeoutMs: options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
    };
    provider = live(options, source, keys, report);
    alerts = batchAlerts((events) => postAlerts(source, events));
  }

  /** Alerts carry the Template key, Version and error class: never the payload. */
  function alert(input: EngineInput, version: number | null, error: unknown) {
    alerts.record({
      template: input.template,
      version,
      errorClass: errorClass(error),
    });
  }

  // Strict mode renders like the publish checks: a variable the data lacks is an error.
  const renderOptions = options.strict ? { strictVariables: true } : {};

  async function render(input: EngineInput & { timeZone?: string }): Promise<RenderedEmail> {
    const unknownLocale = isLocaleTag(input.locale) ? undefined : input.locale;
    if (options.strict && unknownLocale !== undefined) {
      throw new RangeError(
        `locale ${JSON.stringify(unknownLocale)} isn't a locale tag. Use one such as fr, en-US, zh-Hant or es-419.`,
      );
    }
    let bundle: LoadedBundle;
    let email: EngineEmail;
    try {
      bundle = await provider.current();
    } catch (error) {
      alert(input, null, error);
      throw error;
    }
    try {
      email = await renderEmail(bundle, input, {
        ...renderOptions,
        ...(input.timeZone !== undefined && { timeZone: input.timeZone }),
      });
    } catch (error) {
      alert(input, bundle.version, error);
      throw error;
    }
    return unknownLocale === undefined ? email : { ...email, unknownLocale };
  }

  // The payload types are compile-time only; at runtime every SDK is the untyped one.
  const livery: Livery = {
    render,
    async send(input) {
      let email: RenderedEmail;
      try {
        email = await render(input);
      } catch (error) {
        if (options.strict) throw error;
        report(error, { type: "render", template: input.template });
        return { ok: false, stage: "render", error: asError(error) };
      }
      const rendered = {
        version: email.version,
        ...(email.unknownLocale !== undefined && { unknownLocale: email.unknownLocale }),
      };
      try {
        if (!options.adapter) {
          throw new Error("No adapter configured. Pass `adapter` to createLivery() to send.");
        }
        if (!email.from) {
          throw new Error(
            `The Theme has no sender address, so "${input.template}" can't be sent. Set one in Livery and publish.`,
          );
        }
        const to = recipients(input.to);
        const delivery = await options.adapter.deliver({
          from: email.from,
          ...(email.replyTo && { replyTo: email.replyTo }),
          to,
          subject: email.subject,
          html: email.html,
          ...(email.text && { text: email.text }),
        });
        return { ok: true, ...rendered, delivery };
      } catch (error) {
        return { ok: false, stage: "deliver", ...rendered, error: asError(error) };
      }
    },
    loadedVersion() {
      return provider.loaded()?.version;
    },
    close() {
      provider.close();
      alerts.close();
    },
  };
  return livery as Livery<Templates>;
}

const ADDRESS = /^[^\s@<>]+@[^\s@<>]+$/;
const NAMED_ADDRESS = /^[^<>\p{Cc}]*<[^\s@<>]+@[^\s@<>]+>$/u;

/**
 * `to` as a list, refused before the adapter when it's empty or holds something that isn't an
 * address (`ada@example.com` or `Ada <ada@example.com>`), such as a line break that would add a
 * header. The message names the position, never the address.
 */
function recipients(to: string | readonly string[]): string[] {
  const list: unknown[] = typeof to === "string" ? [to] : [...to];
  if (list.length === 0) throw new Error("send() needs at least one recipient in `to`.");
  list.forEach((recipient, index) => {
    const valid =
      typeof recipient === "string" && (ADDRESS.test(recipient) || NAMED_ADDRESS.test(recipient));
    if (!valid) {
      const name = typeof to === "string" ? "`to`" : `\`to[${index}]\``;
      throw new Error(
        `${name} isn't an email address. Use one such as ada@example.com or "Ada <ada@example.com>".`,
      );
    }
  });
  return list as string[];
}

/**
 * Whether the locale chain can read `locale`: a BCP 47 tag starting with a two- or three-letter
 * language, in any case and with `_` or `-` (`fr_ca`, `zh-Hant-TW`). An empty or absent locale
 * means en-US and isn't reported.
 */
function isLocaleTag(locale: string | undefined): boolean {
  if (!locale) return true;
  try {
    const [canonical] = Intl.getCanonicalLocales(locale.replaceAll("_", "-"));
    return canonical !== undefined && /^[a-z]{2,3}(?:-|$)/.test(canonical);
  } catch {
    return false;
  }
}

function isSnapshot(options: LiveryOptions): options is SnapshotOptions {
  return options.snapshot !== undefined;
}

/** The send key, refused early when it could never work or doesn't belong in an app. */
function sendKey(apiKey: unknown): string {
  if (typeof apiKey !== "string" || apiKey.trim() === "") {
    throw new TypeError(
      "apiKey is empty. Pass a send key (lv_live_send_…), for example from process.env.LIVERY_SEND_KEY; create one on the Keys page of the Livery editor.",
    );
  }
  const text = readKeyText(apiKey);
  if (text?.kind === "developer") {
    throw new TypeError(
      "This is a developer key, which can write drafts and request publishes, so it doesn't belong in your app. Use a send key (lv_live_send_…), which only reads published bundles; create one on the Keys page of the Livery editor.",
    );
  }
  if (text === undefined) {
    throw new TypeError(
      "This isn't a Livery API key: it doesn't name a Workspace or Account. Copy a send key (lv_live_send_…) from the Keys page of the Livery editor.",
    );
  }
  return apiKey;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Checked here, so a typo fails at startup with the URL rather than as "Invalid URL" later. */
function apiBaseUrl(baseUrl: string): string {
  let protocol: string | undefined;
  try {
    protocol = new URL(baseUrl).protocol;
  } catch {
    // Not a URL at all.
  }
  if (protocol !== "https:" && protocol !== "http:") {
    throw new TypeError(
      `baseUrl "${baseUrl}" isn't an http or https URL. Use one such as ${HOSTED_API_URL} or http://localhost:8787.`,
    );
  }
  return baseUrl;
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

/**
 * A genuinely signed but older bundle is a replay (rollback publishes a new, higher Version), so
 * a new bundle must have a higher Version than the one already held.
 */
function refuseDowngrade(offered: number, held: number | undefined): void {
  if (held !== undefined && offered <= held) {
    throw new BundleRejectedError(
      `Bundle manifest for Version ${offered} is ${offered < held ? "older than" : "a different bundle for"} Version ${held}, which this SDK already has. Refusing a possible replay.`,
    );
  }
}

function fromSnapshot(file: string, keys: TrustedKeys): BundleProvider {
  let loaded: LoadedBundle | undefined;
  let failure: unknown;
  try {
    // The developer chose this file and there's no API key to name a Workspace, so the
    // snapshot is trusted for whichever Workspace signed it.
    const snapshot: unknown = JSON.parse(readFileSync(file, "utf8"));
    loaded = loadBundle(openSnapshot(snapshot, keys, undefined));
  } catch (error) {
    failure = error;
  }
  return {
    async current() {
      if (!loaded) throw new NoBundleError(failure);
      return loaded;
    },
    loaded: () => loaded,
    close() {},
  };
}

function live(
  options: LiveOptions,
  source: BundleSource,
  keys: TrustedKeys,
  report: (error: unknown, event: LiveryErrorEvent) => void,
): BundleProvider {
  const cacheDir = options.cacheDir ?? defaultCacheDir();
  const cache: DiskCache = cacheDir === false ? noDiskCache : openDiskCache(cacheDir, source);
  let current: { sha256: string; loaded: LoadedBundle } | undefined;
  let etag: string | undefined;
  let inFlight: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  // Bundles are accepted only if signed for the Workspace this SDK reads (ADR 0014): the one a
  // Workspace key names, or the one `workspace` names. A slug fixes it with the first bundle.
  const named = options.workspace;
  let workspace =
    named === undefined
      ? readKeyText(options.apiKey)?.scopeId
      : UUID.test(named)
        ? named.toLowerCase()
        : undefined;

  /** Switches to a snapshot only if it verifies; otherwise throws and keeps the current one. */
  function accept(snapshot: BundleSnapshot): void {
    const loaded = loadBundle(openSnapshot(snapshot, keys, workspace));
    workspace ??= snapshot.manifest.workspace;
    current = { sha256: snapshot.manifest.sha256, loaded };
  }

  async function poll(): Promise<void> {
    const response = await fetchManifest(source, etag);
    if (!response.changed) return;
    const { manifest } = response;
    if (manifest.sha256 !== current?.sha256) {
      refuseDowngrade(manifest.version, current?.loaded.version);
      const snapshot = { manifest, bundle: await fetchBundleFile(source, manifest.sha256) };
      accept(snapshot);
      cache.write(snapshot);
    }
    // Only remembered once the manifest is accepted, so a rejected one is fetched again.
    etag = response.etag;
  }

  /** One poll at a time; callers share the one in flight, and its failure is reported once. */
  function refresh(): Promise<void> {
    inFlight ??= poll()
      .catch((error: unknown) => {
        report(error, { type: "poll" });
        throw error;
      })
      .finally(() => {
        inFlight = undefined;
      });
    return inFlight;
  }

  /** Polls forever in the background. Failures keep the current bundle; the next poll retries. */
  function schedulePoll(): void {
    if (closed) return;
    timer = setTimeout(() => {
      refresh()
        .catch(() => {})
        .finally(schedulePoll);
    }, nextPollDelay());
    // Polling alone must not keep the host process alive.
    timer.unref?.();
  }

  // Startup: the cached bundle first, so the first render needn't wait on the network.
  try {
    accept(cache.read() as BundleSnapshot);
  } catch {
    // Missing, corrupt or no longer trusted: the first poll replaces it.
  }
  void refresh().catch(() => {});
  schedulePoll();

  return {
    async current() {
      // With nothing loaded yet, wait for a poll (and surface why it failed).
      if (!current)
        await refresh().catch((error: unknown) => {
          throw new NoBundleError(error);
        });
      if (!current) throw new NoBundleError("nothing has been published yet");
      return current.loaded;
    },
    loaded: () => current?.loaded,
    close() {
      closed = true;
      clearTimeout(timer);
    },
  };
}
