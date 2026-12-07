ALTER TABLE "slot_overrides" ADD COLUMN "locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "slot_overrides" ADD COLUMN "locked_by_type" text;--> statement-breakpoint
ALTER TABLE "slot_overrides" ADD COLUMN "locked_by_id" text;--> statement-breakpoint
ALTER TABLE "slot_overrides" ADD COLUMN "locked_by_key_id" uuid;--> statement-breakpoint
ALTER TABLE "theme_overrides" ADD COLUMN "locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "theme_overrides" ADD COLUMN "locked_by_type" text;--> statement-breakpoint
ALTER TABLE "theme_overrides" ADD COLUMN "locked_by_id" text;--> statement-breakpoint
ALTER TABLE "theme_overrides" ADD COLUMN "locked_by_key_id" uuid;