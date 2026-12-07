/**
 * Defines plans and puts Accounts on them (docs/adr/0054). There's no billing: the founder runs
 * this on a Fly machine (docs/runbook.md, "Change an Account's plan").
 *
 *   node src/set-plan.ts define <plan> --monthly <emails> --daily <emails> --workspaces <count>
 *                                      [--templates <count>] [--editors <count>]
 *   node src/set-plan.ts assign <plan> <account-id> [<account-id> ...]
 */
import { openPostgresDatabase } from "./db/client.ts";
import { runPlanScript } from "./plans.ts";
import { refuseToStart } from "./startup.ts";

const { DATABASE_URL } = process.env;
if (!DATABASE_URL) refuseToStart("Set DATABASE_URL", "usage");

const db = openPostgresDatabase(DATABASE_URL);
try {
  console.log(JSON.stringify(await runPlanScript(db, process.argv.slice(2))));
} finally {
  await db.close();
}
