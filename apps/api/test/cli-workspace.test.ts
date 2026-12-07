/**
 * `--workspace` and LIVERY_WORKSPACE: an Account developer key works in every Workspace of its
 * Account, so the CLI names the one it means on every request, as the `livery-workspace` header
 * (docs/adr/0069). A Workspace's own key needs none.
 */
import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import type { CreatedApiKey } from "@livery/contract";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));

/** The Owner's Account developer key. */
async function accountKey(workspace: WorkspaceSession): Promise<string> {
  const made = await workspace.owner
    .in("")
    .post(`/v1/accounts/${workspace.accountId}/keys`, { kind: "developer", name: "ci" });
  expect(made.status).toBe(201);
  return ((await made.json()) as CreatedApiKey).key;
}

/** Gives the Workspace a slug of its own, as its Manager would on Settings. */
async function slugged(workspace: WorkspaceSession, slug: string): Promise<string> {
  const response = await workspace.owner.patch("/v1/workspace", { slug });
  expect(response.status).toBe(200);
  return slug;
}

describe("naming the Workspace from the CLI", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function livery(argv: string[], env: Record<string, string>) {
    let stdout = "";
    let stderr = "";
    const exitCode = await runCli(argv, {
      env: { LIVERY_API_URL: BASE_URL, ...env },
      fetch: api.fetch,
      stdout: { write: (chunk: string) => void (stdout += chunk) },
      stderr: { write: (chunk: string) => void (stderr += chunk) },
    });
    return { exitCode, stdout, stderr };
  }

  test("an Account developer key without a Workspace is refused, naming what to add", async () => {
    const workspace = await api.createWorkspace("Acme");
    const key = await accountKey(workspace);

    const pushed = await livery(["push", "--file", templatesFile, "--json"], {
      LIVERY_CLI_KEY: key,
    });

    expect(pushed.exitCode).toBe(1);
    expect(JSON.parse(pushed.stderr)).toMatchObject({ error: { code: "workspace_required" } });
  });

  test("--workspace names it by slug, anywhere on the line, and the push lands there", async () => {
    const workspace = await api.createWorkspace("Harbor Lodge");
    const key = await accountKey(workspace);

    const pushed = await livery(
      ["push", "--workspace", await slugged(workspace, "harbor"), "--file", templatesFile],
      { LIVERY_CLI_KEY: key },
    );

    expect(pushed).toMatchObject({ exitCode: 0, stderr: "" });
    expect((await workspace.get("/v1/templates/booking.confirmed")).status).toBe(200);
  });

  test("LIVERY_WORKSPACE names it by ID, and --workspace=<id> does too", async () => {
    const workspace = await api.createWorkspace("Seaside Inn");
    const key = await accountKey(workspace);

    const fromEnv = await livery(["push", "--file", templatesFile], {
      LIVERY_CLI_KEY: key,
      LIVERY_WORKSPACE: workspace.workspaceId,
    });
    const fromFlag = await livery([`--workspace=${workspace.workspaceId}`, "status", "--json"], {
      LIVERY_CLI_KEY: key,
    });

    expect(fromEnv.exitCode).toBe(0);
    expect(fromFlag.exitCode).toBe(0);
    expect(JSON.parse(fromFlag.stdout)).toMatchObject({ workspaceId: workspace.workspaceId });
  });

  test("a Workspace of another Account is refused", async () => {
    const mine = await api.createWorkspace("Acme");
    const theirs = await api.createWorkspace("Globex");

    const pushed = await livery(
      ["push", "--workspace", theirs.workspaceId, "--file", templatesFile, "--json"],
      { LIVERY_CLI_KEY: await accountKey(mine) },
    );

    expect(pushed.exitCode).toBe(1);
    expect(JSON.parse(pushed.stderr)).toMatchObject({
      error: { code: "workspace_not_in_account" },
    });
  });

  test("--workspace with nothing after it is a usage error", async () => {
    const workspace = await api.createWorkspace("Acme");
    const result = await livery(["status", "--workspace"], { LIVERY_CLI_KEY: workspace.apiKey });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("--workspace");
  });
});
