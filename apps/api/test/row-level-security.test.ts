import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApi, type TestApi } from "./harness.ts";

// Repo hard rule: every app table has row-level security on the Workspace ID, or for an
// Account's own tables on the Account ID (`accountIsolation`, docs/adr/0048). Adding a table
// without `pgTable.withRLS(...)` and a policy fails here.
describe("row-level security", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("every app table has RLS enabled and a policy", async () => {
    const tables = await api.catalog<{ tablename: string; rowsecurity: boolean; policies: number }>(
      `select t.tablename, t.rowsecurity,
              (select count(*)::int from pg_policies p
                where p.schemaname = t.schemaname and p.tablename = t.tablename) as policies
         from pg_tables t
        where t.schemaname = 'public'
        order by t.tablename`,
    );

    expect(tables.length).toBeGreaterThan(0);
    expect(tables.filter((t) => !t.rowsecurity || t.policies === 0)).toEqual([]);
  });

  test("the app does not connect as a role that bypasses RLS", async () => {
    const [role] = await api.catalog<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }>(
      `select rolname, rolsuper, rolbypassrls from pg_roles where rolname = current_user`,
    );
    expect(role).toEqual({ rolname: "livery_app", rolsuper: false, rolbypassrls: false });
  });

  test("Workspace A's key can't read Workspace B's Templates", async () => {
    const a = await api.createWorkspace("A");
    const b = await api.createWorkspace("B");
    const definition = { schema: { type: "object" }, sample: {} };
    expect((await b.put("/v1/templates/booking.confirmed", definition)).status).toBe(200);

    expect((await a.get("/v1/templates/booking.confirmed")).status).toBe(404);
    expect((await b.get("/v1/templates/booking.confirmed")).status).toBe(200);
  });

  test("a query that forgets to filter by Workspace still only sees the current Workspace", async () => {
    const a = await api.createWorkspace("A");
    const b = await api.createWorkspace("B");
    await a.put("/v1/templates/a.only", { schema: {}, sample: {} });
    await b.put("/v1/templates/b.only", { schema: {}, sample: {} });

    const visibleToA = await api.unfilteredTemplateKeys(a.workspaceId);
    expect(visibleToA).toEqual(["a.only"]);
  });

  test("an Account's transaction that forgets to filter by Account still sees only its own Workspaces", async () => {
    const a = await api.createWorkspace("A");
    const b = await api.createWorkspace("B");
    expect((await b.owner.post("/v1/workspaces", { name: "B two" })).status).toBe(201);

    // Each owner's Account also has the first Workspace signing up made, named after them.
    const names = await api.unfilteredAccountWorkspaces(b.accountId);
    expect(names).toHaveLength(3);
    expect(names).toEqual(expect.arrayContaining(["B", "B two"]));
    expect(names).not.toContain("A");
    expect(await api.unfilteredAccountWorkspaces(a.accountId)).not.toContain("B");
  });

  test("a Workspace's transaction sees its own Account's rows and no other Account's", async () => {
    const a = await api.createWorkspace("A");
    const b = await api.createWorkspace("B");

    expect(await api.accountRowsSeenFrom(a.workspaceId)).toEqual({
      accounts: [a.accountId],
      accountMembers: [a.accountId],
    });
    expect(await api.accountRowsSeenFrom(b.workspaceId)).toEqual({
      accounts: [b.accountId],
      accountMembers: [b.accountId],
    });
  });
});
