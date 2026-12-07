-- The worker's notification round (docs/adr/0065) needs to know who has notifications waiting
-- whose 10 minutes are up. It calls this as the app role; it runs as the owner, so it sees every
-- person's rows, and it returns only their IDs and the kinds: the round then sends each one inside
-- that person's own withPerson(). Functions are executable by PUBLIC by default, so no GRANT is
-- needed (and Fly Managed Postgres refuses one).
CREATE FUNCTION due_notifications(since timestamptz) RETURNS TABLE (user_id uuid, kind text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT DISTINCT waiting.user_id, waiting.kind
    FROM notifications waiting
   WHERE waiting.sent_at IS NULL
     AND NOT EXISTS (
       SELECT 1 FROM notifications sent
        WHERE sent.user_id = waiting.user_id
          AND sent.kind = waiting.kind
          AND sent.sent_at > since
     )
$$;
