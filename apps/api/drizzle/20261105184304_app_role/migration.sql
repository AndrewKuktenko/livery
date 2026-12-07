-- The non-owner role the API connects as. It never owns tables and never has BYPASSRLS,
-- so row-level security always applies to it. Migrations run as the owner.
-- CREATE ROLE is cluster-wide, so guard it for databases that share a cluster (CI, tests).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'livery_app') THEN
    CREATE ROLE livery_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
-- Every table the owner creates from now on is usable by the app role (RLS still applies).
-- A host that manages privileges itself (Fly Managed Postgres: its `writer` user holds
-- pg_read_all_data and pg_write_all_data, and it refuses any GRANT naming its users) already
-- gives the app role this, so the grants are skipped there.
DO $$
BEGIN
  IF NOT (pg_has_role('livery_app', 'pg_read_all_data', 'USAGE')
          AND pg_has_role('livery_app', 'pg_write_all_data', 'USAGE')) THEN
    GRANT USAGE ON SCHEMA public TO livery_app;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO livery_app;
  END IF;
END
$$;
