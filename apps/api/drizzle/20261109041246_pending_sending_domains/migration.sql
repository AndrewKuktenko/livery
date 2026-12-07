-- The worker's domain check (docs/adr/0059) needs to know which Workspaces have a Sending domain
-- still waiting for its DNS records. It calls this as the app role; it runs as the owner, so it
-- sees every Workspace's row, and it returns only their IDs: the check then reads and updates
-- each one inside that Workspace's own withWorkspace(). Functions are executable by PUBLIC by
-- default, so no GRANT is needed (and Fly Managed Postgres refuses one).
CREATE FUNCTION pending_sending_domains() RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT workspace_id FROM sending_domains WHERE status = 'pending' ORDER BY checked_at NULLS FIRST
$$;
