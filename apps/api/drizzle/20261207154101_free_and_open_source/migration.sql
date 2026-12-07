-- Livery is free and open source (docs/adr/0124): no more payments, so Stripe's records go.
-- Stripe keeps the invoices; Accounts that paid keep the plan they're on (`accounts.plan`).
DROP POLICY "account_isolation" ON "account_billing";--> statement-breakpoint
DROP TABLE "account_billing";--> statement-breakpoint
-- Free: 5 Workspaces, up to 10 emails in each (and 10 common ones), any number of editors.
UPDATE "plans" SET "workspaces" = 5, "templates" = 10, "editors" = NULL WHERE "name" = 'free';--> statement-breakpoint
-- The plans people paid for stay theirs, free now, and never allow less than Free does.
UPDATE "plans" SET "workspaces" = GREATEST("workspaces", 5), "editors" = NULL WHERE "name" IN ('brand', 'team', 'platform');
