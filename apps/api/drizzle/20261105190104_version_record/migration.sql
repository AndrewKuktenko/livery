ALTER TABLE "versions" ADD COLUMN "author_type" text NOT NULL;--> statement-breakpoint
ALTER TABLE "versions" ADD COLUMN "author_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "versions" ADD COLUMN "source" jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "versions" ADD COLUMN "diff" jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "versions" ADD COLUMN "checks" jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "versions" ADD COLUMN "rollback_to" integer;