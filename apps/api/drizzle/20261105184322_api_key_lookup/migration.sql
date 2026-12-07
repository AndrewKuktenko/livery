-- Resolving an API key happens before we know the Workspace, so RLS would hide the row.
-- This owner-defined function is the one sanctioned cross-Workspace read: it takes a key hash
-- and returns only the Workspace ID. The app role can execute it but can't read api_keys freely.
CREATE FUNCTION livery_workspace_for_api_key(p_key_hash text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT workspace_id FROM api_keys WHERE key_hash = p_key_hash
$$;
--> statement-breakpoint
-- Only the app role may execute it. A host that manages privileges itself (Fly Managed Postgres)
-- refuses both statements; there every role in the database already reads all data, so the
-- default EXECUTE for PUBLIC widens nothing.
DO $$
BEGIN
  IF NOT pg_has_role('livery_app', 'pg_read_all_data', 'USAGE') THEN
    REVOKE ALL ON FUNCTION livery_workspace_for_api_key(text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION livery_workspace_for_api_key(text) TO livery_app;
  END IF;
END
$$;
