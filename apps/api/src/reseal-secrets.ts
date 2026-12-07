/**
 * Re-seals every Provider connection of each Account given, its Workspaces' included, with the
 * first key of LIVERY_SECRETS_KEY. Run it on a Fly machine after putting a new key first in the
 * ring (docs/runbook.md, "Rotate the secrets key"); the old key must still be in the ring.
 *
 *   node src/reseal-secrets.ts <account-id> [<account-id> ...]
 */
import { openPostgresDatabase } from "./db/client.ts";
import { resealSecrets, secretsFromKeyring } from "./secrets.ts";
import { fromEnvOrRefuse, refuseToStart } from "./startup.ts";

const accountIds = process.argv.slice(2);
const { DATABASE_URL, LIVERY_SECRETS_KEY } = process.env;
if (!DATABASE_URL || !LIVERY_SECRETS_KEY || accountIds.length === 0) {
  refuseToStart("Set DATABASE_URL and LIVERY_SECRETS_KEY, and pass the Account IDs", "usage");
}

const secrets = fromEnvOrRefuse(() => secretsFromKeyring(LIVERY_SECRETS_KEY));
const db = openPostgresDatabase(DATABASE_URL);
try {
  const result = await resealSecrets({ db, secrets }, accountIds);
  console.log(JSON.stringify({ keyId: secrets.currentKeyId, ...result }));
} finally {
  await db.close();
}
