import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import type { BundleSnapshot } from "@livery/contract/bundle-types";

/**
 * The last verified bundle on disk, so a restart while Livery is down still renders. It holds
 * the signed manifest and the exact bundle text (the `livery snapshot` format), and is
 * re-verified on every load, so a tampered or corrupt file is just a cache miss.
 *
 * Both directions are best effort: an unreadable or unwritable cache never fails the SDK.
 * Reads and writes are synchronous so the first render never waits (writes happen once per
 * new Version).
 *
 * The directory must belong to this user and be writable by nobody else, or the cache is off:
 * otherwise another local user could plant an older, genuinely signed bundle that the SDK would
 * serve after a restart until its first successful poll.
 */
export interface DiskCache {
  read(): unknown;
  write(snapshot: BundleSnapshot): void;
}

/**
 * `liverymail-<uid>` in the OS temp dir, created private (0700). One per user, because `/tmp`
 * is shared on Linux: a single shared name would let any user create it first.
 */
export function defaultCacheDir(): string {
  return join(tmpdir(), `liverymail-${process.getuid?.() ?? userInfo().username}`);
}

/** Only this user can add or replace files in `dir`. Windows has no POSIX owner or mode bits. */
function isPrivate(dir: string): boolean {
  if (process.platform === "win32") return true;
  try {
    const stats = statSync(dir);
    return stats.isDirectory() && stats.uid === process.getuid?.() && (stats.mode & 0o022) === 0;
  } catch {
    return false;
  }
}

export function openDiskCache(
  dir: string,
  identity: { baseUrl: string; apiKey: string; workspace?: string },
): DiskCache {
  // One file per API, key and Workspace named, so SDKs for different Workspaces can share a
  // directory. The key itself never touches the disk, only a hash of it.
  const named = identity.workspace === undefined ? "" : `\n${identity.workspace}`;
  const id = createHash("sha256")
    .update(`${identity.baseUrl}\n${identity.apiKey}${named}`)
    .digest("hex")
    .slice(0, 32);
  const file = join(dir, `bundle-${id}.json`);

  return {
    read() {
      if (!isPrivate(dir)) return undefined;
      try {
        return JSON.parse(readFileSync(file, "utf8"));
      } catch {
        return undefined;
      }
    },
    write(snapshot) {
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        if (!isPrivate(dir)) return;
        // Write then rename, so a crash mid-write never leaves a torn file under the real name.
        const partial = `${file}.${process.pid}.tmp`;
        writeFileSync(partial, JSON.stringify(snapshot));
        renameSync(partial, file);
      } catch {
        // A read-only or full disk only costs the cache.
      }
    },
  };
}

export const noDiskCache: DiskCache = { read: () => undefined, write: () => {} };
