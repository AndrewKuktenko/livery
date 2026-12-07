import { existsSync } from "node:fs";
import { join } from "node:path";
import { SIGN_IN_PROVIDERS, type SignInProvider } from "@livery/contract";

/**
 * Settings the API's processes (main.ts, worker.ts, migrate.ts, resign-manifests.ts) read from
 * the environment before doing anything, and how they refuse to start when one is missing.
 */

export type Env = Readonly<Record<string, string | undefined>>;

/**
 * Prints `{"error":{"code":"missing_env","message":...}}` to stderr and exits with 1, before
 * anything is served. On Fly a deploy whose machines exit this way fails its health check.
 */
export function refuseToStart(message: string, code = "missing_env"): never {
  console.error(JSON.stringify({ error: { code, message } }));
  process.exit(1);
}

/** Runs `read`; if it throws (a `...FromEnv` function naming what's missing), refuses to start. */
export function fromEnvOrRefuse<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    return refuseToStart(error instanceof Error ? error.message : String(error));
  }
}

/** What main.ts serves: the Postgres-backed API, or the in-memory dev API (dev.ts). */
export type ServeMode =
  | { database: "postgres"; databaseUrl: string; signingKey: string; authSecret: string }
  | { database: "memory"; signingKey?: string; authSecret?: string };

/**
 * DATABASE_URL set: Postgres, which needs LIVERY_SIGNING_KEY and LIVERY_AUTH_SECRET. Unset: the
 * in-memory dev API, which prints a dev password and keys and forgets every write on restart,
 * so `NODE_ENV=production` (fly.toml) refuses it. Throws naming what's missing.
 */
export function serveModeFromEnv(env: Env): ServeMode {
  const { DATABASE_URL: databaseUrl, LIVERY_SIGNING_KEY: signingKey } = env;
  const authSecret = env.LIVERY_AUTH_SECRET;
  if (databaseUrl) {
    const missing = (["LIVERY_SIGNING_KEY", "LIVERY_AUTH_SECRET"] as const).filter(
      (name) => !env[name],
    );
    if (missing.length > 0) throw new Error(`Set ${missing.join(", ")}`);
    return { database: "postgres", databaseUrl, signingKey: signingKey!, authSecret: authSecret! };
  }
  if (env.NODE_ENV === "production") {
    throw new Error(
      "Set DATABASE_URL: production never serves the in-memory dev API (its writes vanish on restart)",
    );
  }
  return {
    database: "memory",
    ...(signingKey ? { signingKey } : {}),
    ...(authSecret ? { authSecret } : {}),
  };
}

/** Where the worker's jobs run: their own process (worker.ts), or inside main.ts's. */
export type WorkerMode = { worker: "separate" } | { worker: "inline"; connectionString: string };

/**
 * LIVERY_WORKER (docs/adr/0113). Unset or `separate`: the API only sends jobs, and worker.ts runs
 * them. `inline`: main.ts runs them too (worker-jobs.ts), so one machine does both; pg-boss then
 * connects to DATABASE_DIRECT_URL, a session, as worker.ts does. Throws naming what's missing.
 */
export function workerModeFromEnv(env: Env): WorkerMode {
  const value = env.LIVERY_WORKER;
  if (!value || value === "separate") return { worker: "separate" };
  if (value !== "inline") throw new Error("LIVERY_WORKER is inline or separate");
  if (!env.DATABASE_URL) {
    throw new Error(
      "LIVERY_WORKER=inline needs DATABASE_URL: the in-memory dev API already runs its jobs in process",
    );
  }
  if (!env.DATABASE_DIRECT_URL) {
    throw new Error(
      "LIVERY_WORKER=inline needs DATABASE_DIRECT_URL (the app role on the direct, unpooled host): pg-boss holds a LISTEN connection and advisory locks",
    );
  }
  return { worker: "inline", connectionString: env.DATABASE_DIRECT_URL };
}

/**
 * LIVERY_EDITOR_DIR: the built editor main.ts serves on the API's origin (docs/adr/0029). The
 * Dockerfile sets it; unset, no editor is served. Throws if it holds no index.html.
 */
export function editorDirFromEnv(env: Env): string | undefined {
  const dir = env.LIVERY_EDITOR_DIR;
  if (!dir) return undefined;
  if (!existsSync(join(dir, "index.html"))) {
    throw new Error(`LIVERY_EDITOR_DIR has no index.html (${dir}): build the editor first`);
  }
  return dir;
}

/**
 * Continue with Google and Continue with GitHub (docs/adr/0115): each is on when its OAuth app's
 * ID and secret are both set, `LIVERY_GOOGLE_CLIENT_ID` and `LIVERY_GOOGLE_CLIENT_SECRET`, and
 * `LIVERY_GITHUB_CLIENT_ID` and `LIVERY_GITHUB_CLIENT_SECRET`. Neither set: that provider is off.
 * One without the other throws, naming the missing one.
 */
export function signInProvidersFromEnv(
  env: Env,
): Partial<Record<SignInProvider, { id: string; secret: string }>> {
  const apps: Partial<Record<SignInProvider, { id: string; secret: string }>> = {};
  for (const provider of SIGN_IN_PROVIDERS) {
    const idName = `LIVERY_${provider.toUpperCase()}_CLIENT_ID`;
    const secretName = `LIVERY_${provider.toUpperCase()}_CLIENT_SECRET`;
    const id = env[idName];
    const secret = env[secretName];
    if (!id && !secret) continue;
    if (!id) throw new Error(`Set ${idName} too, or unset ${secretName}`);
    if (!secret) throw new Error(`Set ${secretName} too, or unset ${idName}`);
    apps[provider] = { id, secret };
  }
  return apps;
}
