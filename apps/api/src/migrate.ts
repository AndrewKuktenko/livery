/**
 * The release step: applies the SQL migrations in apps/api/drizzle, then installs pg-boss's
 * schema and queues, both as the table owner. Fly runs it on every deploy before any machine
 * gets the new image (fly.toml `release_command`); a failure stops the deploy.
 *
 *   DATABASE_OWNER_URL=postgres://owner:...@direct-host/db pnpm db:migrate
 *
 * Use the direct (unpooled) URL: migrations take advisory locks, which need a session.
 */
import { migratePostgres } from "./db/client.ts";
import { installJobs } from "./jobs.ts";
import { refuseToStart } from "./startup.ts";

const ownerUrl = process.env.DATABASE_OWNER_URL;
if (!ownerUrl) refuseToStart("Set DATABASE_OWNER_URL");
await migratePostgres(ownerUrl);
await installJobs({ connectionString: ownerUrl });
console.log(JSON.stringify({ migrated: true }));
