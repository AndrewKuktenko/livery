/**
 * Runs the example in the root README.md (src/root/sync.ts): making a Workspace for a business
 * the platform serves, with its manager invited, through `POST /v1/workspaces` and an Account
 * developer key the dev Owner made.
 */
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { LOCAL_URL, startLocalLivery, type LocalLivery } from "./local-livery.ts";

let local: LocalLivery;
let accountId: string;
beforeAll(async () => {
  local = await startLocalLivery();
  vi.stubGlobal("fetch", local.fetch());
  vi.stubEnv("LIVERY_API_URL", LOCAL_URL);
  const accounts = await local.asOwner("GET", "/v1/accounts");
  [{ accountId }] = ((await accounts.json()) as { accounts: { accountId: string }[] }).accounts as [
    { accountId: string },
  ];
  const created = await local.asOwner("POST", `/v1/accounts/${accountId}/keys`, {
    kind: "developer",
    name: "Platform sync",
  });
  if (created.status !== 201) throw new Error(`Making the Account key answered ${created.status}`);
  vi.stubEnv("LIVERY_ACCOUNT_KEY", ((await created.json()) as { key: string }).key);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await local.close();
});

describe("the root README", () => {
  test("a Workspace is made in the Account, with its manager invited, and a slug is taken once", async () => {
    const { createWorkspaceFor } = await import("../src/root/sync.ts");

    const made = await createWorkspaceFor({
      name: "Fernwick House",
      slug: "fernwick-house",
      managerEmail: "manager@fernwickhouse.example",
    });

    expect(made).toMatchObject({
      slug: "fernwick-house",
      accountId,
      invitation: { email: "manager@fernwickhouse.example", role: "manager" },
    });
    const listed = await local.asOwner("GET", `/v1/accounts/${accountId}/workspaces`);
    const { workspaces } = (await listed.json()) as { workspaces: { slug: string }[] };
    expect(workspaces.map((workspace) => workspace.slug)).toContain("fernwick-house");
    await expect(
      createWorkspaceFor({
        name: "Fernwick House",
        slug: "fernwick-house",
        managerEmail: "other@fernwickhouse.example",
      }),
    ).rejects.toThrow("Livery answered 409");
  });

  test("the API describes itself, Bearer auth included, at /openapi.json", async () => {
    const response = await fetch(`${LOCAL_URL}/openapi.json`);
    const document = (await response.json()) as {
      paths: Record<string, Record<string, unknown>>;
      components: { securitySchemes: Record<string, { scheme: string }> };
    };
    expect(Object.keys(document.paths["/v1/workspaces"]!)).toContain("post");
    expect(document.components.securitySchemes.bearer?.scheme).toBe("bearer");
  });
});
