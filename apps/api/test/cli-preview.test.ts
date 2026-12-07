import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli, type CliIo } from "@liverymail/cli";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));

describe("livery preview", () => {
  let api: TestApi;
  let cwd: string;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), "livery-preview-"));
  });
  afterEach(() => rm(cwd, { recursive: true, force: true }));

  async function livery(workspace: WorkspaceSession, argv: string[]) {
    let stdout = "";
    let stderr = "";
    const opened: string[] = [];
    const io: CliIo = {
      env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
      fetch: api.fetch,
      stdout: { write: (chunk: string) => void (stdout += chunk) },
      stderr: { write: (chunk: string) => void (stderr += chunk) },
      cwd,
      open: async (file) => void opened.push(file),
    };
    const exitCode = await runCli([...argv, "--json"], io);
    return {
      exitCode,
      opened,
      stdout: stdout && JSON.parse(stdout),
      stderr: stderr && JSON.parse(stderr),
    };
  }

  async function workspaceWith(values: Record<string, string>): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Acme");
    expect((await livery(workspace, ["push", "--file", templatesFile])).exitCode).toBe(0);
    for (const [path, value] of Object.entries({
      "/v1/templates/booking.confirmed/slots/subject/en-US": "Booking {{ reference }} is confirmed",
      "/v1/templates/booking.confirmed/slots/preheader/en-US": "See you soon",
      "/v1/templates/booking.confirmed/slots/body/en-US": "<p>Hi {{ firstName }}</p>",
      ...values,
    })) {
      expect((await workspace.put(path, { value })).status).toBe(200);
    }
    return workspace;
  }

  test("writes the email in a locale, rendered from the drafts with the sample payload, and doesn't open it", async () => {
    const workspace = await workspaceWith({});
    await workspace.put("/v1/templates/booking.confirmed/slots/body/fr", {
      value: "<p>Bonjour {{ firstName }}</p>",
    });

    const result = await livery(workspace, [
      "preview",
      "booking.confirmed",
      "--locale",
      "fr-CA",
      "--out",
      "out/booking.html",
    ]);

    const file = join(cwd, "out", "booking.html");
    expect(result).toMatchObject({
      exitCode: 0,
      opened: [],
      stdout: { file, subject: "Booking B-1042 is confirmed", locale: "fr", checks: [] },
    });
    expect(await readFile(file, "utf8")).toContain("Bonjour Ada");
  });

  test("--open opens the written file, which is in the OS temp directory, not the project; --data renders another payload", async () => {
    const workspace = await workspaceWith({});
    const data = { firstName: "Grace", reference: "B-7", date: "1 June" };
    await writeFile(join(cwd, "payload.json"), JSON.stringify(data));

    const result = await livery(workspace, [
      "preview",
      "booking.confirmed",
      "--data",
      "payload.json",
      "--open",
    ]);

    const file = join(tmpdir(), "livery-preview", "booking.confirmed.html");
    expect(result.exitCode).toBe(0);
    expect(result.stdout.file).toBe(file);
    expect(result.opened).toEqual([file]);
    expect(await readdir(cwd)).toEqual(["payload.json"]);
    expect(result.stdout.subject).toBe("Booking B-7 is confirmed");
    expect(await readFile(file, "utf8")).toContain("Hi Grace");
  });

  test("a draft that fails the publish checks exits non-zero with the checks on stderr", async () => {
    const workspace = await workspaceWith({
      "/v1/templates/booking.confirmed/slots/body/en-US": "<p>Hi {{ guestCount }}</p>",
    });

    const result = await livery(workspace, ["preview", "booking.confirmed"]);

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr.error).toMatchObject({
      code: "checks_failed",
      checks: [
        expect.objectContaining({ check: "variables", level: "warning" }),
        expect.objectContaining({ check: "render", level: "error" }),
      ],
    });
  });

  test("without a Template key it prints the usage as a machine-readable error", async () => {
    const workspace = await api.createWorkspace("Acme");

    const result = await livery(workspace, ["preview"]);

    expect(result.exitCode).toBe(1);
    expect(result.stderr.error.code).toBe("usage");
  });
});
