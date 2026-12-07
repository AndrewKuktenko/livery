ALTER TABLE "versions" ADD COLUMN "author_name" text;--> statement-breakpoint
ALTER TABLE "versions" ADD COLUMN "author_email" text;--> statement-breakpoint
ALTER TABLE "versions" ADD COLUMN "author_embed_key_id" text;--> statement-breakpoint
ALTER TABLE "versions" ADD COLUMN "scope" jsonb;