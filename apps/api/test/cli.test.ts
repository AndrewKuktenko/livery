/**
 * The `livery` program as a person at a terminal meets it: readable output by default, `--json`
 * for agents and scripts, help and version, and errors that say what to do next.
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { runCli, type CliIo } from "@liverymail/cli";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi } from "./harness.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));
const cliPackage = JSON.parse(
  readFileSync(new URL("../../../packages/cli/package.json", import.meta.url), "utf8"),
) as { version: string };

describe("the livery CLI", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function livery(argv: string[], io: Partial<CliIo> = {}) {
    let stdout = "";
    let stderr = "";
    const exitCode = await runCli(argv, {
      env: {},
      fetch: api.fetch,
      stdout: { write: (chunk: string) => void (stdout += chunk) },
      stderr: { write: (chunk: string) => void (stderr += chunk) },
      ...io,
    });
    return { exitCode, stdout, stderr };
  }

  test("push prints a readable summary by default, and the same result as JSON with --json", async () => {
    const workspace = await api.createWorkspace("Acme");
    const env = { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL };

    const readable = await livery(["push", "--file", templatesFile], { env });
    const json = await livery(["push", "--file", templatesFile, "--json"], { env });

    expect(readable.exitCode).toBe(0);
    expect(readable.stdout).toContain("booking.confirmed");
    expect(readable.stdout).not.toMatch(/^{/);
    expect(json.exitCode).toBe(0);
    expect(JSON.parse(json.stdout)).toMatchObject({ pushed: ["booking.confirmed"] });
  });

  test("a failure prints a readable message by default, and the JSON error with --json", async () => {
    const env = { LIVERY_API_KEY: "lv_cli_wrong", LIVERY_API_URL: BASE_URL };

    const readable = await livery(["push", "--file", templatesFile], { env });
    const json = await livery(["--json", "push", "--file", templatesFile], { env });

    expect(readable.exitCode).toBe(1);
    expect(readable.stderr).toBe("Error: Missing or unknown API key\n");
    expect(json.exitCode).toBe(1);
    expect(JSON.parse(json.stderr)).toEqual({
      error: { code: "unauthorized", message: "Missing or unknown API key" },
    });
  });

  test.each([["--help"], ["-h"], ["help"]])(
    "`livery %s` prints the usage as plain text and exits 0",
    async (flag) => {
      const result = await livery([flag]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toMatch(/^Usage:/);
      expect(result.stdout).toContain("livery push");
      expect(result.stderr).toBe("");
    },
  );

  test("`livery push --help` prints push's usage and exits 0", async () => {
    const result = await livery(["push", "--help"]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("livery push [--file");
    expect(result.stdout).not.toContain("livery snapshot");
  });

  test("`livery --version` prints the CLI's version", async () => {
    const result = await livery(["--version"]);

    expect(result).toEqual({ exitCode: 0, stdout: `${cliPackage.version}\n`, stderr: "" });
  });

  test("an unknown option is a usage error that names it and shows the command's usage", async () => {
    const readable = await livery(["push", "--fil", "x"]);
    const json = await livery(["push", "--fil", "x", "--json"]);

    expect(readable.exitCode).toBe(1);
    expect(readable.stderr).toContain("--fil");
    expect(readable.stderr).toContain("livery push [--file");
    expect(JSON.parse(json.stderr).error).toMatchObject({ code: "usage" });
  });

  test("an option missing its value is a usage error", async () => {
    const result = await livery(["login", "--key", "--json"]);

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stderr).error.code).toBe("usage");
  });

  test("an unknown command is a usage error that names it", async () => {
    const result = await livery(["pusj"]);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('Unknown command "pusj"');
    expect(result.stderr).toContain("Usage:");
  });

  test("an API that can't be reached is named, with the reason and where the URL comes from", async () => {
    const url = `http://127.0.0.1:${await closedPort()}`;
    const env = { LIVERY_API_KEY: "lv_cli_x", LIVERY_API_URL: url };

    const result = await livery(["push", "--file", templatesFile, "--json"], {
      env,
      fetch: globalThis.fetch,
    });

    expect(result.exitCode).toBe(1);
    const { error } = JSON.parse(result.stderr) as { error: { code: string; message: string } };
    expect(error.code).toBe("unreachable");
    expect(error.message).toContain(url);
    expect(error.message).toContain("ECONNREFUSED");
    expect(error.message).toContain("LIVERY_API_URL");
  });

  test("an API URL that isn't an http(s) URL is refused, naming it", async () => {
    const result = await livery(
      ["login", "--key", "lv_cli_x", "--api-url", "localhost:8787", "--json"],
      { env: {} },
    );

    expect(result.exitCode).toBe(1);
    const { error } = JSON.parse(result.stderr) as { error: { code: string; message: string } };
    expect(error.code).toBe("invalid_api_url");
    expect(error.message).toContain('"localhost:8787"');
    expect(error.message).toContain("http://");
  });

  test("an API URL with a path keeps it: every request goes under that path", async () => {
    const workspace = await api.createWorkspace("Acme");
    const urls: string[] = [];
    const behindPrefix: typeof fetch = (input, init) => {
      const request = new Request(input, init);
      urls.push(request.url);
      return api.fetch(new Request(request.url.replace("/livery/", "/"), request));
    };

    const result = await livery(["push", "--file", templatesFile], {
      env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: `${BASE_URL}/livery/` },
      fetch: behindPrefix,
    });

    expect(result.exitCode).toBe(0);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(url).toMatch(`${BASE_URL}/livery/v1/`);
  });
});

/** A local port nothing listens on, so a connection to it is refused at once. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}
