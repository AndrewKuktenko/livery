import { isSendKey } from "@livery/contract/api-key";
import type { HostedConfig, RenderServerConfig, SelfHostedConfig } from "./app.ts";

/**
 * The Render server's configuration from the environment, or an Error naming the variable that's
 * wrong, so main.ts refuses to start rather than fail on the first request:
 *
 *   LIVERY_RENDER_MODE            `self-hosted` (default) or `hosted`.
 *   LIVERY_SDK_KEY                self-hosted, required: the one send key it renders with.
 *   LIVERY_WORKSPACE              self-hosted, with an Account send key: the Workspace (ID or
 *                                 slug) a request that names none renders for.
 *   LIVERY_CACHE_DIR              self-hosted: where the last good bundle is kept (default: the
 *                                 SDK's, `liverymail-<uid>` in the OS temp directory), or `off`.
 *   LIVERY_API_URL                the Livery API (default: Livery's hosted API).
 *   LIVERY_PUBLIC_KEYS            the keys bundles are signed with, as JSON `{"<key id>": "<key>"}`
 *                                 (default: Livery's own; the dev API prints its own on start).
 *   LIVERY_MAX_WORKSPACES         hosted: how many Workspaces' SDKs stay in memory (default 500).
 *   LIVERY_RATE_LIMIT_PER_SECOND  hosted: each Workspace's (an Account key's: Account's)
 *                                 sustained rate (default 50).
 *   LIVERY_RATE_LIMIT_BURST       hosted: the same bucket's burst (default 100).
 */
export function configFromEnv(env: Record<string, string | undefined>): RenderServerConfig {
  const mode = env.LIVERY_RENDER_MODE ?? "self-hosted";
  const common = {
    ...(env.LIVERY_API_URL && { apiUrl: env.LIVERY_API_URL }),
    ...(env.LIVERY_PUBLIC_KEYS && { publicKeys: publicKeys(env.LIVERY_PUBLIC_KEYS) }),
  };
  if (mode === "hosted") {
    if (env.LIVERY_CACHE_DIR) {
      throw new Error(
        "LIVERY_CACHE_DIR is set, but hosted mode keeps nothing on disk. Unset it, or use LIVERY_RENDER_MODE=self-hosted.",
      );
    }
    if (env.LIVERY_SDK_KEY) {
      throw new Error(
        "LIVERY_SDK_KEY is set, but hosted mode renders for whichever SDK key calls. Unset it, or use LIVERY_RENDER_MODE=self-hosted.",
      );
    }
    if (env.LIVERY_WORKSPACE) {
      throw new Error(
        "LIVERY_WORKSPACE is set, but hosted mode renders for whichever Workspace each request names. Unset it, or use LIVERY_RENDER_MODE=self-hosted.",
      );
    }
    const perSecond = positive(env, "LIVERY_RATE_LIMIT_PER_SECOND");
    const burst = positive(env, "LIVERY_RATE_LIMIT_BURST");
    const maxWorkspaces = positive(env, "LIVERY_MAX_WORKSPACES");
    const config: HostedConfig = {
      mode,
      ...common,
      ...(maxWorkspaces !== undefined && { maxWorkspaces }),
      ...((perSecond !== undefined || burst !== undefined) && {
        rateLimit: {
          ...(perSecond !== undefined && { perSecond }),
          ...(burst !== undefined && { burst }),
        },
      }),
    };
    return config;
  }
  if (mode !== "self-hosted") {
    throw new Error(`LIVERY_RENDER_MODE is "${mode}". Use self-hosted (the default) or hosted.`);
  }
  const sdkKey = env.LIVERY_SDK_KEY;
  if (!sdkKey) {
    throw new Error(
      "LIVERY_SDK_KEY is unset. Self-hosted, the Render server renders with one send key (lv_live_send_…) from the Keys page of the Livery editor.",
    );
  }
  if (!isSendKey(sdkKey)) {
    throw new Error(
      "LIVERY_SDK_KEY isn't a send key. Copy one (lv_live_send_…) from the Keys page of the Livery editor.",
    );
  }
  const config: SelfHostedConfig = {
    mode,
    sdkKey,
    ...common,
    ...(env.LIVERY_WORKSPACE && { workspace: env.LIVERY_WORKSPACE }),
    ...(env.LIVERY_CACHE_DIR && {
      cacheDir: env.LIVERY_CACHE_DIR === "off" ? false : env.LIVERY_CACHE_DIR,
    }),
  };
  return config;
}

function publicKeys(value: string): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    // Reported below.
  }
  const valid =
    typeof parsed === "object" &&
    parsed !== null &&
    !Array.isArray(parsed) &&
    Object.values(parsed).every((key) => typeof key === "string");
  if (!valid) {
    throw new Error(
      'LIVERY_PUBLIC_KEYS isn\'t a JSON object of key IDs and keys, such as {"dev-2026-11":"<base64url key>"}. The dev API prints its publicKeys on start.',
    );
  }
  return parsed as Record<string, string>;
}

function positive(env: Record<string, string | undefined>, name: string): number | undefined {
  const value = env[name];
  if (value === undefined || value === "") return undefined;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) {
    throw new Error(`${name} is "${value}". Use a whole number, 1 or more.`);
  }
  return number;
}
