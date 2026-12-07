/**
 * Re-signs the current manifest of each Workspace given, with LIVERY_SIGNING_KEY. Run it on a
 * Fly machine after switching the API to a new key (docs/runbook.md, "Rotate the bundle
 * signing key"); it uses the API's own DATABASE_URL, LIVERY_SIGNING_KEY and LIVERY_R2_*.
 *
 *   node src/resign-manifests.ts <workspace-id> [<workspace-id> ...]
 */
import { openPostgresDatabase } from "./db/client.ts";
import { resignCurrentManifests } from "./resign.ts";
import { signerFromEnv } from "./signing.ts";
import { fromEnvOrRefuse, refuseToStart } from "./startup.ts";
import { bundleStoreFromEnv } from "./storage/from-env.ts";

const workspaceIds = process.argv.slice(2);
const { DATABASE_URL, LIVERY_SIGNING_KEY } = process.env;
if (!DATABASE_URL || !LIVERY_SIGNING_KEY || workspaceIds.length === 0) {
  refuseToStart(
    "Set DATABASE_URL, LIVERY_SIGNING_KEY and LIVERY_R2_*, and pass the Workspace IDs to re-sign",
    "usage",
  );
}

const bundles = fromEnvOrRefuse(() => bundleStoreFromEnv(process.env, { production: true }));
const signer = signerFromEnv(LIVERY_SIGNING_KEY);
const db = openPostgresDatabase(DATABASE_URL);
try {
  const result = await resignCurrentManifests({ db, bundles, signer }, workspaceIds);
  console.log(JSON.stringify({ keyId: signer.keyId, ...result }));
} finally {
  await db.close();
}
