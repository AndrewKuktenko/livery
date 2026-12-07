import type { CurrentMember } from "@livery/contract";
import { refuseSendKey, request } from "./api.ts";
import { writeCredentials } from "./credentials.ts";
import { CliError } from "./errors.ts";
import type { Output } from "./output.ts";

/**
 * Checks a CLI key with Livery (`GET /v1/me`), then stores it for push, snapshot, preview and
 * mcp. Nothing is stored unless the key works and belongs to a member, so a send key is refused.
 */
export async function login(options: {
  key: string | undefined;
  apiUrl: string;
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
}): Promise<Output> {
  const apiKey = options.key?.trim();
  if (!apiKey) {
    throw new CliError(
      "missing_api_key",
      "Run `livery login` at a terminal and type the CLI key, or pipe it in: `livery login < key.txt`.",
    );
  }
  refuseSendKey(apiKey, "This key");
  const api = { apiKey, baseUrl: options.apiUrl, fetch: options.fetch };
  const me = await request<CurrentMember>(api, "GET", "/v1/me");
  const file = await writeCredentials(options.env, { apiKey, apiUrl: options.apiUrl });
  const json = {
    workspaceId: me.workspaceId,
    workspaceName: me.workspaceName,
    role: me.role,
    apiUrl: options.apiUrl,
    file,
  };
  const text = [
    `Logged in to ${me.workspaceName} (${me.workspaceId}) as ${me.role}, at ${options.apiUrl}.`,
    `The key is stored in ${file}.`,
  ].join("\n");
  return { json, text };
}
