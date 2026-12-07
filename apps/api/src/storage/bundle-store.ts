/**
 * Where published bundle files and their signed manifests live. Keys are scoped by Workspace,
 * so one Workspace can never fetch another's bundle even if it guesses the hash.
 *
 * Production uses Cloudflare R2 (`r2.ts`, chosen by `bundleStoreFromEnv` in from-env.ts);
 * tests and local runs use the in-memory store.
 */
export interface BundleStore {
  put(workspaceId: string, sha256: string, body: string): Promise<void>;
  get(workspaceId: string, sha256: string): Promise<string | undefined>;
  /** The signed manifest of one Version, keyed by its number and bundle hash. */
  putManifest(workspaceId: string, version: ManifestKey, body: string): Promise<void>;
  getManifest(workspaceId: string, version: ManifestKey): Promise<string | undefined>;
  /**
   * Removes every bundle and manifest of a Workspace that no longer exists (stored-files.ts), and
   * says how many files went.
   */
  removeAll(workspaceId: string): Promise<number>;
}

/**
 * The prefix every key of one owner starts with, `<id>/`. Refuses anything that isn't an ID
 * whole: an empty or partial prefix would match other owners' files, or every file there is.
 */
export function ownerPrefix(ownerId: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(ownerId)) {
    throw new Error(`${JSON.stringify(ownerId)} is not an ID: no files are removed`);
  }
  return `${ownerId}/`;
}

/** Removes the keys of `files` under an owner's prefix, and says how many. */
export function removeUnder(files: Map<string, unknown>, ownerId: string): number {
  const prefix = ownerPrefix(ownerId);
  const keys = [...files.keys()].filter((key) => key.startsWith(prefix));
  for (const key of keys) files.delete(key);
  return keys.length;
}

/**
 * The bundle hash is part of the key so that two concurrent publishes racing for the same
 * Version number can't overwrite each other's manifest: only the one whose row commits is read.
 */
export interface ManifestKey {
  number: number;
  bundleSha256: string;
}

export function bundleObjectKey(workspaceId: string, sha256: string): string {
  return `${workspaceId}/bundles/${sha256}.json`;
}

export function manifestObjectKey(workspaceId: string, version: ManifestKey): string {
  return `${workspaceId}/manifests/${version.number}-${version.bundleSha256}.json`;
}

export function createMemoryBundleStore(): BundleStore {
  const files = new Map<string, string>();
  return {
    async put(workspaceId, sha256, body) {
      files.set(bundleObjectKey(workspaceId, sha256), body);
    },
    async get(workspaceId, sha256) {
      return files.get(bundleObjectKey(workspaceId, sha256));
    },
    async putManifest(workspaceId, version, body) {
      files.set(manifestObjectKey(workspaceId, version), body);
    },
    async getManifest(workspaceId, version) {
      return files.get(manifestObjectKey(workspaceId, version));
    },
    async removeAll(workspaceId) {
      return removeUnder(files, workspaceId);
    },
  };
}
