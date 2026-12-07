-- Versions are read-and-insert-only for the app role on every host, including one where the app
-- role has pg_write_all_data and no grant can be revoked (Fly Managed Postgres). The owner is
-- unaffected: a Workspace's deletion cascades to its Versions as the table owner.
CREATE FUNCTION livery_versions_are_immutable() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user = 'livery_app' THEN
    RAISE EXCEPTION 'Versions can''t be changed or deleted: rollback publishes a new Version'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
--> statement-breakpoint
CREATE TRIGGER versions_are_immutable BEFORE UPDATE OR DELETE ON "versions"
  FOR EACH ROW EXECUTE FUNCTION livery_versions_are_immutable();
--> statement-breakpoint
CREATE TRIGGER versions_are_not_truncated BEFORE TRUNCATE ON "versions"
  FOR EACH STATEMENT EXECUTE FUNCTION livery_versions_are_immutable();
