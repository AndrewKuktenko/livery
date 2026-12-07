/**
 * Finishing the job from the terminal: `livery status` says where the Workspace stands, and
 * `livery request-publish` asks a person to publish the drafts (ADR 0022).
 */
import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));

describe("livery status and livery request-publish", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function livery(workspace: WorkspaceSession, argv: string[]) {
    let stdout = "";
    let stderr = "";
    const exitCode = await runCli(argv, {
      env: { LIVERY_CLI_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
      fetch: api.fetch,
      stdout: { write: (chunk: string) => void (stdout += chunk) },
      stderr: { write: (chunk: string) => void (stderr += chunk) },
    });
    return { exitCode, stdout, stderr };
  }

  async function json(workspace: WorkspaceSession, argv: string[]) {
    const result = await livery(workspace, [...argv, "--json"]);
    return {
      exitCode: result.exitCode,
      stdout: result.stdout && JSON.parse(result.stdout),
      stderr: result.stderr && JSON.parse(result.stderr),
    };
  }

  async function workspaceWithDrafts(): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Acme");
    expect((await livery(workspace, ["push", "--file", templatesFile])).exitCode).toBe(0);
    for (const [path, value] of Object.entries({
      "/v1/templates/booking.confirmed/slots/subject/en-US": "Booking {{ reference }} is confirmed",
      "/v1/templates/booking.confirmed/slots/body/en-US": "<p>Hi {{ firstName }}</p>",
    })) {
      expect((await workspace.put(path, { value })).status).toBe(200);
    }
    return workspace;
  }

  test("status names the Workspace and the key's role, and says nothing is published yet", async () => {
    const workspace = await workspaceWithDrafts();

    const result = await json(workspace, ["status"]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toEqual({
      workspaceId: workspace.workspaceId,
      workspaceName: "Acme",
      role: "manager",
      apiUrl: BASE_URL,
      templates: ["booking.confirmed"],
      publishedVersion: null,
      unpublishedChanges: true,
      pendingPublishRequests: [],
    });
  });

  test("request-publish asks a person to publish, with a note, and status then shows it waiting", async () => {
    const workspace = await workspaceWithDrafts();

    const asked = await json(workspace, ["request-publish", "--note", "First copy"]);
    const status = await json(workspace, ["status"]);
    const readable = await livery(workspace, ["status"]);

    expect(asked.exitCode).toBe(0);
    expect(asked.stdout).toMatchObject({ status: "pending", note: "First copy", version: null });
    expect(status.stdout.pendingPublishRequests).toEqual([
      { requestId: asked.stdout.requestId, note: "First copy", createdAt: asked.stdout.createdAt },
    ]);
    expect(readable.stdout).toContain("Acme");
    expect(readable.stdout).toContain("1 publish request waiting");
  });

  test("request-publish says in words that a person approves it in the editor", async () => {
    const workspace = await workspaceWithDrafts();

    const result = await livery(workspace, ["request-publish"]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatch(/Manager/);
    expect(result.stdout).toMatch(/editor/);
  });

  test("after a publish, status shows the Version and no unpublished changes", async () => {
    const workspace = await workspaceWithDrafts();
    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);

    const result = await json(workspace, ["status"]);

    expect(result.stdout).toMatchObject({ publishedVersion: 1, unpublishedChanges: false });
  });

  test("request-publish with drafts that fail the checks exits non-zero with the checks", async () => {
    const workspace = await workspaceWithDrafts();
    await workspace.put("/v1/templates/booking.confirmed/slots/body/en-US", {
      value: "<p>Hi {{ guestCount }}</p>",
    });

    const result = await json(workspace, ["request-publish"]);
    const readable = await livery(workspace, ["request-publish"]);

    expect(result.exitCode).toBe(1);
    expect(result.stderr.error).toMatchObject({
      code: "checks_failed",
      checks: [
        expect.objectContaining({ check: "variables", level: "warning" }),
        expect.objectContaining({ check: "render", level: "error" }),
      ],
    });
    expect(readable.stderr).toContain("error: ");
  });
});
