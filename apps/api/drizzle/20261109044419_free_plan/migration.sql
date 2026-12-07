-- The Free plan (docs/adr/0054), which every Account starts on: 3,000 built-in sends a UTC month,
-- 100 a UTC day, and 1 Workspace. Other plans are defined by the operator's plan script.
INSERT INTO "plans" ("name", "monthly_allowance", "daily_cap", "workspaces") VALUES ('free', 3000, 100, 1);
