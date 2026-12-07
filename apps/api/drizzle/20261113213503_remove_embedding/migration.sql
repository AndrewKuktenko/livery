-- The embedded editor is removed (docs/adr/0106). Embed editors' rows go first: their test sends
-- and publish requests named no Member, and the columns below become NOT NULL.
DELETE FROM "test_mail_log" WHERE "member_id" IS NULL;--> statement-breakpoint
DELETE FROM "publish_requests" WHERE "request_source" = 'embed_editor';--> statement-breakpoint
-- A Version an Embed editor published keeps its number and content; its author is no Member any
-- more, and its name isn't an assistant's. Runs as the table owner, whom versions_are_immutable lets through.
UPDATE "versions" SET "author_type" = 'member', "author_name" = NULL WHERE "author_type" = 'embed_editor';--> statement-breakpoint
DROP POLICY "workspace_isolation" ON "editor_sessions";--> statement-breakpoint
DROP POLICY "account_isolation" ON "account_embed_keys";--> statement-breakpoint
DROP POLICY "account_isolation" ON "account_embed_settings";--> statement-breakpoint
DROP TABLE "editor_sessions";--> statement-breakpoint
DROP TABLE "account_embed_keys";--> statement-breakpoint
DROP TABLE "account_embed_settings";--> statement-breakpoint
ALTER TABLE "test_mail_log" DROP CONSTRAINT "test_mail_log_one_sender";--> statement-breakpoint
ALTER TABLE "versions" DROP COLUMN "author_email";--> statement-breakpoint
ALTER TABLE "versions" DROP COLUMN "author_embed_key_id";--> statement-breakpoint
ALTER TABLE "audit_events" DROP COLUMN "actor";--> statement-breakpoint
ALTER TABLE "test_mail_log" DROP COLUMN "editor_id";--> statement-breakpoint
ALTER TABLE "publish_requests" DROP COLUMN "request_source";--> statement-breakpoint
ALTER TABLE "publish_requests" DROP COLUMN "requested_by_editor";--> statement-breakpoint
ALTER TABLE "test_mail_log" ALTER COLUMN "member_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "publish_requests" ALTER COLUMN "member_id" SET NOT NULL;