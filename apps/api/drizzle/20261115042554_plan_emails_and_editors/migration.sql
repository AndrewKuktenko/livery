ALTER TABLE "plans" ADD COLUMN "templates" integer;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "editors" integer;--> statement-breakpoint
-- Free has at most 5 emails and 1 person who edits (docs/adr/0116). Every other plan already
-- defined (staging's, the pilot's) keeps no limit on either until the plan script says otherwise.
UPDATE "plans" SET "templates" = 5, "editors" = 1 WHERE "name" = 'free';
