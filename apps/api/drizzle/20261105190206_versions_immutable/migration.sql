-- A Version never changes after it is written, and history is never rewritten: rollback inserts
-- a new Version. The app role may only read and insert Versions. Deleting a Workspace still
-- cascades, because foreign-key actions run as the table owner.
-- On a host that gives the app role pg_write_all_data (Fly Managed Postgres) there is no grant to
-- revoke; the trigger in versions_immutable_trigger enforces this on every host.
DO $$
BEGIN
  IF NOT pg_has_role('livery_app', 'pg_write_all_data', 'USAGE') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON "versions" FROM livery_app;
  END IF;
END
$$;
