CREATE TABLE "plans" (
	"name" text PRIMARY KEY,
	"monthly_allowance" integer NOT NULL,
	"daily_cap" integer NOT NULL,
	"workspaces" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "allowance_notice_at" timestamp with time zone;--> statement-breakpoint
CREATE POLICY "plans_readable" ON "plans" AS PERMISSIVE FOR SELECT TO "livery_app" USING (true);--> statement-breakpoint
CREATE POLICY "plans_operator" ON "plans" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.operator_scope', true) = 'on') WITH CHECK (current_setting('app.operator_scope', true) = 'on');