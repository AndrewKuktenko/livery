-- Version and publish-request diffs gain `values`: each listed path's value before and after
-- (VersionDiff in the contract). Backfills rows written before, from the stored sources. Runs as
-- the table owner, so the app role's missing UPDATE on "versions" doesn't apply.

-- A Version's diff is against the Version numbered one below it.
UPDATE "versions" AS v
SET "diff" = v."diff" || jsonb_build_object('values', COALESCE((
  SELECT jsonb_object_agg(p.path, jsonb_build_object(
    'before', prev."source" -> p.path,
    'after', v."source" -> p.path
  ))
  FROM (
    SELECT jsonb_array_elements_text(v."diff" -> 'added') AS path
    UNION ALL SELECT jsonb_array_elements_text(v."diff" -> 'changed')
    UNION ALL SELECT jsonb_array_elements_text(v."diff" -> 'removed')
  ) AS p
  LEFT JOIN "versions" AS prev
    ON prev."workspace_id" = v."workspace_id" AND prev."number" = v."number" - 1
), '{}'::jsonb))
WHERE v."diff" -> 'values' IS NULL;
--> statement-breakpoint

-- A request's diff is against the newest Version when it was made (for a `published` request,
-- the one before the Version it became, which was created in the same transaction).
UPDATE "publish_requests" AS r
SET "diff" = r."diff" || jsonb_build_object('values', COALESCE((
  SELECT jsonb_object_agg(p.path, jsonb_build_object(
    'before', base."source" -> p.path,
    'after', r."source" -> p.path
  ))
  FROM (
    SELECT jsonb_array_elements_text(r."diff" -> 'added') AS path
    UNION ALL SELECT jsonb_array_elements_text(r."diff" -> 'changed')
    UNION ALL SELECT jsonb_array_elements_text(r."diff" -> 'removed')
  ) AS p
  LEFT JOIN LATERAL (
    SELECT b."source" FROM "versions" AS b
    WHERE b."workspace_id" = r."workspace_id"
      AND b."created_at" <= r."created_at"
      AND (r."status" <> 'published' OR b."number" < r."version")
    ORDER BY b."number" DESC
    LIMIT 1
  ) AS base ON true
), '{}'::jsonb))
WHERE r."diff" -> 'values' IS NULL;
