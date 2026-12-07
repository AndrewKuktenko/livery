/**
 * API keys say what they are in the clear: `lv_<mode>_<kind>_<scope id>_<secret>`, such as
 * `lv_live_send_<workspace id>_…` or `lv_test_developer_<account id>_…` (docs/adr/0055). The
 * scope ID is the Workspace's for a Workspace key and the Account's for an Account key; the text
 * doesn't say which, the API does. Keys made before v3 read `lv_sdk_<workspace id>_…` (a send
 * key) and `lv_cli_<workspace id>_…` (a developer key), and keep working as Workspace live keys.
 *
 * The SDK reads the Workspace from a Workspace send key and refuses any bundle signed for another
 * Workspace, so the key alone configures it. See
 * docs/adr/0014-bundles-are-bound-to-a-workspace-and-never-go-back.md.
 *
 * No imports but uuid.ts, on purpose: the SDK loads this at runtime as `@livery/contract/api-key`
 * without pulling in Zod.
 */
import { UUID_PATTERN } from "./uuid.ts";

/** Livery's hosted API, where these keys work: the SDK's and the CLI's default. */
export const HOSTED_API_URL = "https://api.liverymail.com";

/**
 * What a key does. A send key renders and sends, and reads published bundles: it goes in an
 * app's config. A developer key belongs to one person and drafts, pushes and asks for a publish,
 * with that person's current role: the CLI, the MCP server, scripts.
 */
export const KEY_KINDS = ["send", "developer"] as const;
export type KeyKind = (typeof KEY_KINDS)[number];

/** A test key never delivers to a real inbox; a live key does. */
export const KEY_MODES = ["live", "test"] as const;
export type KeyMode = (typeof KEY_MODES)[number];

/**
 * A Workspace key works in its Workspace. An Account key works in every Workspace of its
 * Account, and names the one it means on each call.
 */
export const KEY_SCOPES = ["account", "workspace"] as const;
export type KeyScope = (typeof KEY_SCOPES)[number];

/** What a key's text says about it. `legacy` for the `lv_sdk_` and `lv_cli_` forms. */
export interface KeyText {
  mode: KeyMode;
  kind: KeyKind;
  /** The Workspace's ID for a Workspace key (always, when `legacy`), the Account's for an Account key. */
  scopeId: string;
  legacy: boolean;
}

const KEY = new RegExp(`^lv_(live|test)_(send|developer)_(${UUID_PATTERN})_[A-Za-z0-9_-]+$`);
const LEGACY_KEY = new RegExp(`^lv_(sdk|cli)_(${UUID_PATTERN})_[A-Za-z0-9_-]+$`);

/** The prefix every key of this mode and kind for this Workspace or Account starts with. */
export function apiKeyPrefix(key: { mode: KeyMode; kind: KeyKind }, scopeId: string): string {
  return `lv_${key.mode}_${key.kind}_${scopeId}_`;
}

/** What `apiKey`'s text says, or undefined if it isn't in a Livery key's form. */
export function readKeyText(apiKey: string): KeyText | undefined {
  const current = KEY.exec(apiKey);
  if (current) {
    const [, mode, kind, scopeId] = current as unknown as [string, KeyMode, KeyKind, string];
    return { mode, kind, scopeId, legacy: false };
  }
  const legacy = LEGACY_KEY.exec(apiKey);
  if (!legacy) return undefined;
  return {
    mode: "live",
    kind: legacy[1] === "sdk" ? "send" : "developer",
    scopeId: legacy[2]!,
    legacy: true,
  };
}

/** No send key Livery makes is longer, so a longer one is refused before it costs anything. */
export const MAX_SEND_KEY_LENGTH = 256;

/** Whether `key` is in a send key's form (`lv_<mode>_send_<id>_<secret>`, or `lv_sdk_…`), valid or not. */
export function isSendKey(key: string): boolean {
  return key.length <= MAX_SEND_KEY_LENGTH && readKeyText(key)?.kind === "send";
}

/** Whether `key` is in a developer key's form (`lv_<mode>_developer_…`, or `lv_cli_…`). */
export function isDeveloperKey(key: string): boolean {
  return readKeyText(key)?.kind === "developer";
}
