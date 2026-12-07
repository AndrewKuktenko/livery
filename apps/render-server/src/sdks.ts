import { createLivery, type Livery } from "liverymail";

/**
 * Livery's refusal of a key for a Workspace: 401 or 403 (revoked, never valid, a Workspace its
 * Account doesn't have, or a Workspace key naming another Workspace), or 400 (an Account key
 * naming no Workspace). `code` and `message` are Livery's, when its answer had them.
 */
export interface Refusal {
  status: number;
  code?: string;
  message?: string;
}

/** One SDK per SDK key, Workspace named and strictness, made on first use. */
export interface PooledSdk {
  readonly livery: Livery;
  /** Livery's refusal, while its last answer for this key and Workspace was one. */
  refusal(): Refusal | undefined;
}

/**
 * Hosted, a key is only a key once Livery accepts it: until then its SDK waits apart from the
 * others, and a key Livery refuses is dropped.
 */
export interface Probation {
  /** How many SDKs for keys Livery hasn't answered yet stay in memory, apart from the others. */
  capacity: number;
  /** How long a key Livery refused is answered 401 without asking Livery again, in ms. */
  refusedForMs: number;
  /** The clock for `refusedForMs`, in ms (monotonic). */
  now: () => number;
}

export interface SdkPoolOptions {
  apiUrl: string | undefined;
  publicKeys: Readonly<Record<string, string>> | undefined;
  fetch: typeof fetch;
  /** Where each SDK keeps its last good bundle (undefined: the SDK's default), or false for none. */
  cacheDir: string | false | undefined;
  /** How many SDKs for keys Livery accepted stay in memory; the least recently used is closed. */
  capacity: number;
  /** Hosted only. Without it, every SDK goes straight into the pool and is never dropped. */
  probation?: Probation;
  /** Told when an SDK's poll fails. Never given recipient data. */
  onPollError: (key: string, workspace: string | undefined, error: Error) => void;
}

export interface SdkPool {
  /**
   * The SDK for `key` and the Workspace it names (undefined: the key's own, for a Workspace
   * key), made (and polling) on first use, and marked most recently used.
   */
  get(key: string, workspace: string | undefined, strict: boolean): PooledSdk;
  /** Whether `key` has an SDK in memory for `workspace`, strict or not. */
  has(key: string, workspace: string | undefined): boolean;
  /** Hosted: Livery's refusal of `key` for `workspace`, if it refused lately and the SDK was dropped. */
  refusedLately(key: string, workspace: string | undefined): Refusal | undefined;
  close(): void;
}

/** Keys (with the Workspace named) remembered as refused, at most; the oldest is forgotten first. */
const MAX_REFUSED = 10_000;

/** An Account key and the Workspace it names; a Workspace key alone, or naming its own Workspace. */
const identity = (key: string, workspace: string | undefined) =>
  JSON.stringify([key, workspace ?? null]);

/** Strict mode is an SDK option, so a key that asks for both gets two SDKs. */
const poolKey = (key: string, workspace: string | undefined, strict: boolean) =>
  JSON.stringify([strict ? "strict" : "lenient", key, workspace ?? null]);

/** Livery's status, and its error's code and message when the body is a Livery error. */
async function refusalOf(response: Response): Promise<Refusal> {
  try {
    const body = (await response.clone().json()) as {
      error?: { code?: unknown; message?: unknown };
    };
    const { code, message } = body.error ?? {};
    return {
      status: response.status,
      ...(typeof code === "string" && { code }),
      ...(typeof message === "string" && { message }),
    };
  } catch {
    return { status: response.status };
  }
}

/**
 * A least-recently-used pool of SDKs, one per key and Workspace named: an Account send key
 * gets one per Workspace of its Account it renders for. Each polls its own bundle (with ETags and
 * signature checks, all the SDK's own), so a Workspace that stops calling costs nothing once it's
 * evicted. Hosted, an SDK joins the pool only once Livery answers its key, so keys anyone can
 * invent never evict a Workspace's SDK, and one Livery refuses is closed and dropped
 * (docs/adr/0041).
 */
export function createSdkPool(options: SdkPoolOptions): SdkPool {
  const accepted = new Map<string, PooledSdk>();
  const pending = new Map<string, PooledSdk>();
  /** Key and Workspace → when and how Livery refused it. */
  const refusedAt = new Map<string, { at: number; refusal: Refusal }>();
  const { probation } = options;

  /** Adds `sdk` as the most recently used, closing the least recently used past `capacity`. */
  function admit(into: Map<string, PooledSdk>, name: string, sdk: PooledSdk, capacity: number) {
    into.delete(name);
    into.set(name, sdk);
    // A Map iterates in insertion order, so the first entry is the least recently used. A
    // render already under way with an evicted SDK still finishes: close() only stops polling.
    for (const [oldest, evicted] of into) {
      if (into.size <= capacity) break;
      into.delete(oldest);
      evicted.livery.close();
    }
  }

  function drop(name: string, sdk: PooledSdk) {
    for (const from of [accepted, pending]) {
      if (from.get(name) === sdk) from.delete(name);
    }
    sdk.livery.close();
  }

  function make(key: string, workspace: string | undefined, strict: boolean): PooledSdk {
    const name = poolKey(key, workspace, strict);
    const who = identity(key, workspace);
    let refusal: Refusal | undefined;
    // Livery's answers tell whether the key still works for this Workspace: the SDK itself
    // keeps rendering its last good bundle after a key is revoked, and a server must not.
    const watched: typeof fetch = async (input, init) => {
      const response = await options.fetch(input, init);
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        refusal = await refusalOf(response);
        if (probation) {
          refusedAt.delete(who);
          refusedAt.set(who, { at: probation.now(), refusal });
          if (refusedAt.size > MAX_REFUSED) refusedAt.delete(refusedAt.keys().next().value!);
          drop(name, sdk);
        }
      } else if (response.status < 500) {
        refusal = undefined;
        if (probation && pending.get(name) === sdk) {
          pending.delete(name);
          admit(accepted, name, sdk, options.capacity);
        }
      }
      return response;
    };
    const livery = createLivery({
      apiKey: key,
      ...(workspace !== undefined && { workspace }),
      ...(options.apiUrl !== undefined && { baseUrl: options.apiUrl }),
      ...(options.publicKeys !== undefined && { publicKeys: options.publicKeys }),
      fetch: watched,
      ...(options.cacheDir !== undefined && { cacheDir: options.cacheDir }),
      strict,
      onError: (error, event) => {
        if (event.type === "poll") options.onPollError(key, workspace, error);
      },
    });
    const sdk: PooledSdk = { livery, refusal: () => refusal };
    return sdk;
  }

  return {
    get(key, workspace, strict) {
      const name = poolKey(key, workspace, strict);
      const known = accepted.get(name);
      if (known) {
        admit(accepted, name, known, options.capacity);
        return known;
      }
      let sdk = pending.get(name);
      if (!sdk) {
        // Its first fetch starts at once, so it's in a pool before Livery can answer.
        sdk = make(key, workspace, strict);
        if (!probation) {
          admit(accepted, name, sdk, options.capacity);
          return sdk;
        }
      }
      if (probation) admit(pending, name, sdk, probation.capacity);
      return sdk;
    },
    has(key, workspace) {
      return [poolKey(key, workspace, false), poolKey(key, workspace, true)].some(
        (name) => accepted.has(name) || pending.has(name),
      );
    },
    refusedLately(key, workspace) {
      const who = identity(key, workspace);
      const remembered = refusedAt.get(who);
      if (remembered === undefined || !probation) return undefined;
      if (probation.now() - remembered.at < probation.refusedForMs) return remembered.refusal;
      refusedAt.delete(who);
      return undefined;
    },
    close() {
      for (const sdk of [...accepted.values(), ...pending.values()]) sdk.livery.close();
      accepted.clear();
      pending.clear();
    },
  };
}
