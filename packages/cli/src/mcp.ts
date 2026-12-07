/**
 * The local MCP server (`livery mcp`): Livery's shared MCP tools (`@livery/mcp`, the same set
 * the API serves remotely at `/mcp`), each calling the Livery API with the CLI key. The agent
 * has exactly the rights of the key's Member, and every write lands in the audit log with that
 * key.
 */
import { readFile, stat } from "node:fs/promises";
import { extname } from "node:path";
import { MAX_IMAGE_BYTES, type CurrentMember } from "@livery/contract";
import { createLiveryMcpServer, LiveryApiError, type LiveryApi } from "@livery/mcp";
import type { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { request, type ApiConnection } from "./api.ts";
import { CliError } from "./errors.ts";
import { cliVersion } from "./version.ts";

/** An image file's type from its name; the API refuses anything else. */
const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
};

/**
 * The tools' API calls over HTTP with the key; a `CliError` becomes the agent's error result.
 * `upload_image` reads an image from an address or a file here, on the person's own machine,
 * without the key.
 */
function overHttp(api: ApiConnection): LiveryApi {
  return {
    async request<T>(method: string, path: string, body?: unknown): Promise<T> {
      try {
        return await request<T>(api, method, path, body);
      } catch (error) {
        if (!(error instanceof CliError)) throw error;
        throw new LiveryApiError(error.code, error.message, error.details);
      }
    },
    async fetchImage(url: string) {
      const address = new URL(url);
      if (address.protocol !== "https:" && address.protocol !== "http:") {
        throw new LiveryApiError("invalid_url", `${url} isn't an http or https address`);
      }
      let response: Response;
      try {
        response = await api.fetch(address, { headers: { accept: "image/*" } });
      } catch (error) {
        throw new LiveryApiError("image_unreachable", `Couldn't read ${url}: ${String(error)}`);
      }
      if (!response.ok) {
        throw new LiveryApiError("image_unreachable", `${url} answered ${response.status}`);
      }
      const length = Number(response.headers.get("content-length") ?? 0);
      if (length > MAX_IMAGE_BYTES) {
        await response.body?.cancel();
        throw new LiveryApiError(
          "payload_too_large",
          `${url} is ${String(Math.ceil(length / 1000))} KB; an email's images are at most ${String(MAX_IMAGE_BYTES / 1000)} KB. Make it smaller: save it as a JPEG (artwork without transparency too) at the width it shows at, twice that for sharp screens, and upload its bytes as \`data\`.`,
        );
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      return { bytes, contentType: response.headers.get("content-type") };
    },
    async readImage(path: string) {
      let size: number;
      try {
        size = (await stat(path)).size;
      } catch (error) {
        throw new LiveryApiError("image_unreadable", `Couldn't read ${path}: ${String(error)}`);
      }
      // Over the limit: refused before reading, with the size the upload's own check names.
      if (size > MAX_IMAGE_BYTES) return { bytes: new Uint8Array(size), contentType: null };
      const bytes = new Uint8Array(await readFile(path));
      const extension = extname(path).slice(1).toLowerCase();
      return { bytes, contentType: IMAGE_TYPES[extension] ?? null };
    },
  };
}

export function createMcpServer(api: ApiConnection): McpServer {
  return createLiveryMcpServer(overHttp(api), cliVersion());
}

/**
 * `livery mcp`: checks the key first (so a bad key fails like any other command, before the
 * protocol starts), then serves the tools over this process's stdin and stdout until the host
 * closes stdin. Logs go to stderr only: stdout is the protocol channel.
 */
export async function serveMcp(api: ApiConnection): Promise<void> {
  const me = await request<CurrentMember>(api, "GET", "/v1/me");
  const stdinClosed = new Promise<void>((resolve) => {
    process.stdin.once("end", resolve);
    process.stdin.once("close", resolve);
  });
  const handle = serveStdio(() => createMcpServer(api));
  process.stderr.write(`livery mcp: serving Workspace ${me.workspaceId} as ${me.role}\n`);
  await stdinClosed;
  await handle.close();
}
