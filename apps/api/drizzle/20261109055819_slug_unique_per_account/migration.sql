ALTER TABLE "workspaces" DROP CONSTRAINT "workspaces_slug_key";--> statement-breakpoint
DROP INDEX "workspaces_account_id_index";--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_account_slug" UNIQUE("account_id","slug");