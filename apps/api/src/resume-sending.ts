/**
 * Resumes built-in sending for each Account given, after Livery paused it over bounces or
 * complaints (docs/adr/0059) and its Owner has dealt with the cause. Run it on a Fly machine
 * (docs/runbook.md, "Resume a paused Account").
 *
 *   node src/resume-sending.ts <account-id> [<account-id> ...]
 */
import { resumeSending } from "./builtin-sending.ts";
import { openPostgresDatabase } from "./db/client.ts";
import { refuseToStart } from "./startup.ts";

const accountIds = process.argv.slice(2);
const { DATABASE_URL } = process.env;
if (!DATABASE_URL || accountIds.length === 0) {
  refuseToStart("Set DATABASE_URL, and pass the Account IDs", "usage");
}

const db = openPostgresDatabase(DATABASE_URL);
try {
  console.log(JSON.stringify(await resumeSending(db, accountIds)));
} finally {
  await db.close();
}
