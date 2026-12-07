import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli, type CliIo } from "@liverymail/cli";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi } from "./harness.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));

describe("livery login", () => {
  let api: TestApi;
  let configHome: string;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());
  beforeEach(async () => {
    configHome = await mkdtemp(join(tmpdir(), "livery-login-"));
  });
  afterEach(() => rm(configHome, { recursive: true, force: true }));

  /** Runs the CLI with a private config directory and `env` on top. */
  async function livery(argv: string[], env: Record<string, string> = {}, fetchImpl = api.fetch) {
    let stdout = "";
    let stderr = "";
    const io: CliIo = {
      env: { XDG_CONFIG_HOME: configHome, ...env },
      fetch: fetchImpl,
      stdout: { write: (chunk: string) => void (stdout += chunk) },
      stderr: { write: (chunk: string) => void (stderr += chunk) },
    };
    const exitCode = await runCli([...argv, "--json"], io);
    return { exitCode, stdout: stdout && JSON.parse(stdout), stderr: stderr && JSON.parse(stderr) };
  }

  test("checks the key with Livery, stores it readable only by the user, and names the Workspace it is for", async () => {
    const workspace = await api.createWorkspace("Acme");

    const result = await livery(["login", "--key", workspace.apiKey, "--api-url", BASE_URL]);

    const file = join(configHome, "livery", "credentials.json");
    expect(result).toEqual({
      exitCode: 0,
      stdout: {
        workspaceId: workspace.workspaceId,
        workspaceName: "Acme",
        role: "manager",
        apiUrl: BASE_URL,
        file,
      },
      stderr: "",
    });
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(await readFile(file, "utf8")).toContain(workspace.apiKey);
  });

  test("later commands use the stored key and API URL", async () => {
    const workspace = await api.createWorkspace("Acme");
    await livery(["login", "--key", workspace.apiKey, "--api-url", BASE_URL]);
    const urls: string[] = [];
    const recording: typeof fetch = (input, init) => {
      urls.push(new Request(input, init).url);
      return api.fetch(input, init);
    };

    const pushed = await livery(["push", "--file", templatesFile], {}, recording);

    expect(pushed.exitCode).toBe(0);
    expect(urls).toContain(`${BASE_URL}/v1/templates/booking.confirmed`);
    for (const url of urls) expect(url).toMatch(`${BASE_URL}/v1/`);
    expect((await workspace.get("/v1/templates/booking.confirmed")).status).toBe(200);
  });

  test("LIVERY_API_KEY overrides the stored key", async () => {
    const stored = await api.createWorkspace("Stored");
    const fromEnv = await api.createWorkspace("From env");
    await livery(["login", "--key", stored.apiKey, "--api-url", BASE_URL]);

    const pushed = await livery(["push", "--file", templatesFile], {
      LIVERY_API_KEY: fromEnv.apiKey,
    });

    expect(pushed.exitCode).toBe(0);
    expect((await fromEnv.get("/v1/templates/booking.confirmed")).status).toBe(200);
    expect((await stored.get("/v1/templates/booking.confirmed")).status).toBe(404);
  });

  test("an unknown key fails with a machine-readable error and stores nothing", async () => {
    const result = await livery(["login", "--key", "lv_cli_wrong", "--api-url", BASE_URL]);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toEqual({
      error: { code: "unauthorized", message: "Missing or unknown API key" },
    });
    const after = await livery(["push", "--file", templatesFile]);
    expect(after.stderr.error.code).toBe("missing_api_key");
  });

  test("a send key is refused before Livery is asked, saying the CLI needs a developer key", async () => {
    const workspace = await api.createWorkspace("Acme");
    const sdkKey = await workspace.owner.createKey("send");
    const urls: string[] = [];
    const recording: typeof fetch = (input, init) => {
      urls.push(new Request(input, init).url);
      return api.fetch(input, init);
    };

    const result = await livery(["login", "--key", sdkKey, "--api-url", BASE_URL], {}, recording);

    expect(result.exitCode).toBe(1);
    expect(result.stderr.error.code).toBe("forbidden");
    expect(result.stderr.error.message).toMatch(/send key.*developer key \(lv_live_developer_/s);
    expect(urls).toEqual([]);
  });

  test("a send key in the environment is refused the same way by every command", async () => {
    const workspace = await api.createWorkspace("Acme");
    const sdkKey = await workspace.owner.createKey("send");

    const result = await livery(["push", "--file", templatesFile], {
      LIVERY_CLI_KEY: sdkKey,
      LIVERY_API_URL: BASE_URL,
    });

    expect(result.exitCode).toBe(1);
    expect(result.stderr.error.code).toBe("forbidden");
    expect(result.stderr.error.message).toContain("LIVERY_CLI_KEY");
    expect(result.stderr.error.message).toMatch(/send key.*developer key \(lv_live_developer_/s);
  });

  test("LIVERY_CLI_KEY overrides LIVERY_API_KEY and the stored key", async () => {
    const stored = await api.createWorkspace("Stored");
    const fallback = await api.createWorkspace("Fallback");
    const fromEnv = await api.createWorkspace("From env");
    await livery(["login", "--key", stored.apiKey, "--api-url", BASE_URL]);

    const pushed = await livery(["push", "--file", templatesFile], {
      LIVERY_CLI_KEY: fromEnv.apiKey,
      LIVERY_API_KEY: fallback.apiKey,
    });

    expect(pushed.exitCode).toBe(0);
    expect((await fromEnv.get("/v1/templates/booking.confirmed")).status).toBe(200);
    expect((await fallback.get("/v1/templates/booking.confirmed")).status).toBe(404);
    expect((await stored.get("/v1/templates/booking.confirmed")).status).toBe(404);
  });

  test("at a terminal without --key, it asks for the key without echoing it", async () => {
    const workspace = await api.createWorkspace("Acme");
    const questions: string[] = [];
    let stdout = "";

    const exitCode = await runCli(["login", "--api-url", BASE_URL], {
      env: { XDG_CONFIG_HOME: configHome },
      fetch: api.fetch,
      stdout: { write: (chunk: string) => void (stdout += chunk) },
      stderr: { write: () => true },
      promptSecret: async (question) => {
        questions.push(question);
        return `${workspace.apiKey}\n`;
      },
    });

    expect(exitCode).toBe(0);
    expect(questions).toEqual([expect.stringContaining("Developer key")]);
    expect(stdout).toContain("Acme");
    expect(stdout).not.toContain(workspace.apiKey);
    const file = join(configHome, "livery", "credentials.json");
    expect(await readFile(file, "utf8")).toContain(workspace.apiKey);
  });

  test("without --key or a piped key, it explains how to log in", async () => {
    const result = await livery(["login"]);

    expect(result.exitCode).toBe(1);
    expect(result.stderr.error.code).toBe("missing_api_key");
  });
});
