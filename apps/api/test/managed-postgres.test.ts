/**
 * Fly Managed Postgres (docs/runbook.md) manages its users' privileges itself: `livery_app` is a
 * member of `writer`, which holds pg_read_all_data and pg_write_all_data, and any GRANT or REVOKE
 * that names one of its users fails with "MPG system roles cannot be modified". Here PGlite plays
 * that host: the same memberships, and an event trigger that rejects every GRANT and REVOKE.
 * The release step (migrations, then pg-boss) must apply on it, the API must work as the app role,
 * and Versions must still be read-and-insert-only for that role.
 */
import { PGlite } from "@electric-sql/pglite";
import { fromPglite } from "pg-boss";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { APP_ROLE, openPgliteDatabase } from "../src/db/client.ts";
import { installJobs, startWorker } from "../src/jobs.ts";
import { createTestApi, type TestApi } from "./harness.ts";

async function managedPostgres(): Promise<PGlite> {
  const postgres = await PGlite.create();
  await postgres.exec(`
    CREATE ROLE ${APP_ROLE} NOLOGIN NOSUPERUSER NOBYPASSRLS;
    GRANT pg_read_all_data, pg_write_all_data TO ${APP_ROLE};
    CREATE FUNCTION host_manages_privileges() RETURNS event_trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'MPG system roles cannot be modified' USING ERRCODE = 'insufficient_privilege';
    END
    $$;
    CREATE EVENT TRIGGER host_manages_privileges ON ddl_command_start
      WHEN TAG IN ('GRANT', 'REVOKE', 'ALTER DEFAULT PRIVILEGES')
      EXECUTE FUNCTION host_manages_privileges();
  `);
  return postgres;
}

describe("on a host that manages privileges itself (Fly Managed Postgres)", () => {
  let postgres: PGlite;
  let api: TestApi;
  beforeAll(async () => {
    postgres = await managedPostgres();
    api = await createTestApi({ database: await openPgliteDatabase(postgres) });
  });
  afterAll(() => api?.close());

  test("the migrations apply, and the API works as the app role: keys, drafts, publish", async () => {
    const workspace = await api.createWorkspace("Acme");
    expect(
      (
        await workspace.put("/v1/templates/booking.confirmed", {
          schema: { type: "object" },
          sample: {},
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await workspace.put("/v1/templates/booking.confirmed/slots/subject/en-US", {
          value: "Booking confirmed",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await workspace.put("/v1/templates/booking.confirmed/slots/body/en-US", {
          value: "<p>See you soon</p>",
        })
      ).status,
    ).toBe(200);
    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);
    expect((await workspace.get("/v1/versions/1")).status).toBe(200);
  });

  test("Versions still can't be changed or deleted by the app role", async () => {
    const workspace = await api.createWorkspace("Beacon");
    expect((await workspace.put("/v1/theme/footer", { value: "Beacon" })).status).toBe(200);
    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);

    const asApp = async (statement: string) => {
      await postgres.exec("BEGIN");
      try {
        await postgres.query(`select set_config('app.workspace_id', $1, true)`, [
          workspace.workspaceId,
        ]);
        expect((await postgres.query("select current_user as role")).rows).toEqual([
          { role: APP_ROLE },
        ]);
        return await postgres.query(statement);
      } finally {
        await postgres.exec("ROLLBACK");
      }
    };
    expect((await asApp("select count(*)::int as n from versions")).rows).toEqual([{ n: 1 }]);
    await expect(asApp("update versions set author_id = 'someone else'")).rejects.toThrow(
      /Versions can't be changed/,
    );
    await expect(asApp("delete from versions")).rejects.toThrow(/Versions can't be changed/);
  });

  test("the release step installs pg-boss without granting, and the worker runs as the app role", async () => {
    const boss = await managedPostgres();
    try {
      const connection = { db: fromPglite(boss), backend: "pglite" as const };
      await installJobs(connection, ["test.echo"]);
      await boss.exec(`SET ROLE ${APP_ROLE}`);
      let received!: (data: unknown) => void;
      const done = new Promise((resolve) => (received = resolve));
      const worker = await startWorker(connection, {
        "test.echo": async (data) => received(data),
      });
      await worker.send("test.echo", { hello: "world" });
      expect(await done).toEqual({ hello: "world" });
      await worker.stop();
    } finally {
      await boss.close();
    }
  });
});
