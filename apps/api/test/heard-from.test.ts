/**
 * "How did you hear about Livery?" is asked once, of an Account's Owners, and kept with the
 * Account so the operator can count which channels bring people in.
 */
import { afterAll, beforeAll, expect, test } from "vitest";
import { createTestApi, type TestApi } from "./harness.ts";

let api: TestApi;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

test("an Owner answers once, and the answer stays with the Account", async () => {
  // Signed in as the editor is, naming no Workspace: the question is the Account's.
  const owner = await api.signUp("harbour-inn@example.test");
  const listed = (await (await owner.get("/v1/workspaces")).json()) as {
    workspaces: { accountId: string }[];
  };
  const path = `/v1/accounts/${listed.workspaces[0]!.accountId}/heard-from`;
  expect(await (await owner.get(path)).json()).toEqual({ source: null, detail: null });

  const answered = await owner.put(path, { source: "other", detail: "  A podcast " });
  expect(answered.status).toBe(200);
  expect(await answered.json()).toEqual({ source: "other", detail: "A podcast" });
  expect(await (await owner.get(path)).json()).toEqual({
    source: "other",
    detail: "A podcast",
  });

  // Skipping is an answer too, so the question doesn't come back; an empty detail is none.
  const skipped = await owner.put(path, { source: "skipped", detail: "" });
  expect(await skipped.json()).toEqual({ source: "skipped", detail: null });
});

test("only the Account's Owners see or answer it", async () => {
  const workspace = await api.createWorkspace("Pine Clinic");
  const path = `/v1/accounts/${workspace.accountId}/heard-from`;
  const manager = await workspace.addMember("manager");
  expect((await manager.get(path)).status).toBe(404);
  expect((await manager.put(path, { source: "search" })).status).toBe(404);

  // An Admin of the Account reaches it, but the question is its Owners'.
  const viewer = await workspace.addMember("viewer");
  const { people } = (await (
    await workspace.owner.get(`/v1/accounts/${workspace.accountId}/people`)
  ).json()) as { people: { userId: string; email: string }[] };
  const { userId } = people.find((p) => p.email === viewer.email)!;
  const made = await workspace.owner.patch(`/v1/accounts/${workspace.accountId}/people/${userId}`, {
    accountRole: "admin",
  });
  expect(made.status).toBe(200);
  expect((await viewer.get(path)).status).toBe(403);
  expect((await viewer.put(path, { source: "search" })).status).toBe(403);

  // Another Account's Owner is told there's no such Account.
  const other = await api.createWorkspace("Elsewhere");
  expect((await other.owner.get(path)).status).toBe(404);
});

test("an answer outside the list, or too long, is refused", async () => {
  const workspace = await api.createWorkspace("Salon Nine");
  const path = `/v1/accounts/${workspace.accountId}/heard-from`;
  expect((await workspace.owner.put(path, { source: "billboard" })).status).toBe(400);
  expect(
    (await workspace.owner.put(path, { source: "other", detail: "x".repeat(201) })).status,
  ).toBe(400);
  expect((await workspace.owner.put(path, { source: "search", extra: true })).status).toBe(400);
});
