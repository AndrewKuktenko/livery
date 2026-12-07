ALTER TABLE "audit_events" ADD COLUMN "level" jsonb;--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "body" jsonb;--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "change" jsonb;