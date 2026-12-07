/**
 * `livery mcp` as an assistant's host runs it: `livery login` stores a developer key, then the
 * real bin serves the MCP tools over its stdin and stdout, and a real MCP client builds an email
 * through it. The Livery API here is a small fake on a local port that records what it's sent
 * (the tools themselves are tested against the real API in apps/api/test/mcp.test.ts): this
 * checks the CLI's own part, the stored key, the stdio channel, a multipart upload and reading
 * an image from an address without the key.
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const BIN = fileURLToPath(new URL("../src/bin.ts", import.meta.url));
const KEY = "lv_live_developer_stdiotest";
/** A 1×1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

interface Seen {
  method: string;
  path: string;
  authorization: string | undefined;
  body: unknown;
}

/** A fake Livery API: the routes `livery login`, create_email and upload_image call. */
function fakeLivery(seen: Seen[]): Server {
  const templates = new Map<string, Record<string, unknown>>();
  return createServer((incoming, response) => {
    void (async () => {
      const request = await asRequest(incoming);
      const path = new URL(request.url).pathname;
      const authorization = request.headers.get("authorization") ?? undefined;
      const form = path === "/v1/images" ? await request.formData() : undefined;
      const file = form?.get("file");
      const text = form ? "" : await request.text();
      seen.push({
        method: request.method,
        path,
        authorization,
        body:
          file instanceof File
            ? { name: file.name, type: file.type, size: file.size }
            : text && JSON.parse(text),
      });
      if (path === "/pictures/logo.png") return send(response, 200, PNG, "image/png");
      if (authorization !== `Bearer ${KEY}`) {
        return send(response, 401, {
          error: { code: "unauthorized", message: "Missing or unknown API key" },
        });
      }
      if (path === "/v1/me") {
        return send(response, 200, {
          workspaceId: "ws_acme",
          workspaceName: "Acme",
          role: "developer",
        });
      }
      if (path === "/v1/templates")
        return send(response, 200, { templates: [...templates.values()] });
      const key = /^\/v1\/templates\/([a-z_.]+)$/.exec(path)?.[1];
      if (key && request.method === "PUT") {
        const { schema, sample, source, name } = JSON.parse(text) as Record<string, unknown>;
        const template = { key, schema, sample, source, name, critical: false, common: null };
        templates.set(key, template);
        return send(response, 200, template);
      }
      if (path === "/v1/images" && request.method === "POST") {
        return send(response, 201, {
          url: "https://images.livery.test/ws_acme/1f2e.png",
          contentType: "image/png",
          bytes: (file as File).size,
        });
      }
      return send(response, 404, { error: { code: "not_found", message: `No ${path}` } });
    })();
  });
}

function send(response: ServerResponse, status: number, body: unknown, type = "application/json") {
  response.writeHead(status, { "content-type": type });
  response.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function asRequest(incoming: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const chunk of incoming) chunks.push(chunk as Buffer);
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (typeof value === "string") headers.set(name, value);
  }
  const body = ["GET", "HEAD"].includes(incoming.method!) ? undefined : Buffer.concat(chunks);
  return new Request(`http://127.0.0.1${incoming.url!}`, {
    method: incoming.method!,
    headers,
    body,
  });
}

/** The JSON inside a tool result's <livery-data> tags. */
function dataOf(result: unknown): Record<string, unknown> {
  const [block] = (result as { content: { text: string }[] }).content;
  return JSON.parse(/<livery-data>\n([\s\S]*)\n<\/livery-data>$/.exec(block!.text)![1]!) as Record<
    string,
    unknown
  >;
}

describe("livery mcp over stdio, with the key livery login stored", () => {
  const seen: Seen[] = [];
  let server: Server;
  let apiUrl: string;
  let home: string;
  beforeAll(async () => {
    server = fakeLivery(seen);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    apiUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
    home = await mkdtemp(join(tmpdir(), "livery-mcp-"));
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(home, { recursive: true, force: true });
  });

  test("an assistant creates an email and uploads its logo from an address", async () => {
    const env = { PATH: process.env.PATH ?? "", HOME: home };
    await promisify(execFile)(process.execPath, [BIN, "login", "--key", KEY, "--api-url", apiUrl], {
      env,
    });

    // No key in the environment: `livery mcp` uses the one `livery login` stored.
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [BIN, "mcp"],
      env,
      stderr: "ignore",
    });
    const client = new Client(
      { name: "livery-cli-test", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    await client.connect(transport);
    const { tools } = await client.listTools();
    const created = await client.callTool({
      name: "create_email",
      arguments: { name: "Spring sale" },
    });
    const uploaded = await client.callTool({
      name: "upload_image",
      arguments: { url: `${apiUrl}/pictures/logo.png` },
    });
    await client.close();

    expect(tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(["create_email", "set_details", "set_design", "upload_image"]),
    );
    expect(dataOf(created)).toMatchObject({ key: "spring_sale", name: "Spring sale" });
    expect(dataOf(uploaded)).toEqual({
      url: "https://images.livery.test/ws_acme/1f2e.png",
      contentType: "image/png",
      bytes: PNG.length,
    });
    // `livery login` and `livery mcp` each check the key first (GET /v1/me).
    expect(seen[0]).toMatchObject({ path: "/v1/me", authorization: `Bearer ${KEY}` });
    const calls = seen.filter(({ path }) => path !== "/v1/me");
    expect(calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "GET /v1/templates",
      "PUT /v1/templates/spring_sale",
      "GET /pictures/logo.png",
      "POST /v1/images",
    ]);
    expect(calls[1]!.body).toMatchObject({
      name: "Spring sale",
      source: "editor",
      starter: "blank",
    });
    // The picture is read without the key; the upload goes as a file, with it.
    expect(calls[2]!.authorization).toBeUndefined();
    expect(calls[3]).toMatchObject({
      authorization: `Bearer ${KEY}`,
      body: { name: "logo.png", type: "image/png", size: PNG.length },
    });
  });
});
