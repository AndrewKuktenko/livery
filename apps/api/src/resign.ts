/**
 * Re-signs each Workspace's current manifest with the API's current key: the last step of a
 * signing key rotation (docs/runbook.md). A manifest's signed payload (format, Workspace,
 * Version number, bundle hash) doesn't change, so the bundle and its ETag stay the same; only the signature
 * and key ID do. Older Versions aren't re-signed: rollback re-signs them when they come back.
 */
import type { BundleManifest } from "@livery/contract";
import { withWorkspace, type Database } from "./db/client.ts";
import { latestVersion } from "./publish.ts";
import type { BundleSigner } from "./signing.ts";
import type { BundleStore } from "./storage/bundle-store.ts";

export async function resignCurrentManifests(
  deps: { db: Database; bundles: BundleStore; signer: BundleSigner },
  workspaceIds: readonly string[],
): Promise<{ resigned: number; skipped: number }> {
  let resigned = 0;
  for (const workspaceId of workspaceIds) {
    const latest = await withWorkspace(deps.db, workspaceId, (tx) =>
      latestVersion(tx, workspaceId),
    );
    const stored = latest && (await deps.bundles.getManifest(workspaceId, latest));
    if (!latest || stored === undefined) continue;
    const { format, workspace, version, sha256 } = JSON.parse(stored) as BundleManifest;
    const manifest = deps.signer.sign({ format, workspace, version, sha256 });
    await deps.bundles.putManifest(workspaceId, latest, JSON.stringify(manifest));
    resigned++;
  }
  return { resigned, skipped: workspaceIds.length - resigned };
}
