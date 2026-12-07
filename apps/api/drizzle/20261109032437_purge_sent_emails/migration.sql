-- The Sent log keeps a recipient for 30 days (docs/adr/0052). The worker's daily job calls this
-- as the app role; it runs as the owner, so it reaches every Workspace's rows, which no other
-- app code can. It does one thing: clear the recipient, subject, HTML and error message of rows
-- older than 30 days, keeping the rest for counts. The 30 days are fixed here, so no caller can
-- clear newer rows. Functions are executable by PUBLIC by default, so no GRANT is needed (and a
-- host that manages privileges itself, Fly Managed Postgres, refuses one).
CREATE FUNCTION purge_sent_emails() RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH purged AS (
    UPDATE sent_emails
       SET recipient = NULL, subject = NULL, html = NULL, error_message = NULL, purged_at = now()
     WHERE created_at < now() - interval '30 days'
       AND purged_at IS NULL
    RETURNING 1
  )
  SELECT count(*)::integer FROM purged
$$;
