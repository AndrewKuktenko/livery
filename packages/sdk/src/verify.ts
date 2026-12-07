import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import type { Bundle, BundleManifest, BundleSnapshot } from "@livery/contract/bundle-types";
import { manifestSigningPayload } from "@livery/contract/signing";

/**
 * Livery's bundle signing keys, by key ID: raw Ed25519 public keys, base64url. The SDK runs
 * only bundles signed by one of these. Adding a key here (and keeping the old one until every
 * deployed SDK has it) is how the signing key rotates.
 *
 * `livery-2026-11` is production's (https://api.liverymail.com), generated 2026-11-15 (docs/runbook.md,
 * "Generate a signing key"); its private half is only in Fly's secrets and the founder's password
 * manager. Staging and the dev API sign with their own keys: pass those as `publicKeys`.
 */
export const LIVERY_PUBLIC_KEYS: Readonly<Record<string, string>> = {
  "livery-2026-11": "_01e07bBOR2tb1HK63Cd5xO-lXa5oWGLNB9GEBeG3M4",
};

export class BundleRejectedError extends Error {
  override readonly name = "BundleRejectedError";
}

export type TrustedKeys = ReadonlyMap<string, KeyObject>;

export function trustedKeys(publicKeys: Readonly<Record<string, string>>): TrustedKeys {
  return new Map(Object.entries(publicKeys).map(([keyId, x]) => [keyId, publicKey(keyId, x)]));
}

/** A raw Ed25519 public key is 32 bytes: 43 base64url characters, unpadded. */
const RAW_ED25519 = /^[A-Za-z0-9_-]{43}$/;

function publicKey(keyId: string, x: unknown): KeyObject {
  const problem = new TypeError(
    `publicKeys[${JSON.stringify(keyId)}] isn't a base64url Ed25519 public key. A raw Ed25519 public key is 43 characters.`,
  );
  if (typeof x !== "string" || !RAW_ED25519.test(x)) throw problem;
  try {
    return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" });
  } catch (error) {
    throw Object.assign(problem, { cause: error });
  }
}

/** Throws unless the manifest is signed by a trusted key. */
export function verifyManifest(manifest: BundleManifest, keys: TrustedKeys): void {
  const key = keys.get(manifest.keyId);
  if (!key) {
    throw new BundleRejectedError(
      `Bundle manifest is signed with key "${manifest.keyId}", which this SDK doesn't trust.`,
    );
  }
  const signature = Buffer.from(manifest.signature, "base64url");
  if (signature.length === 0 || !verify(null, manifestSigningPayload(manifest), key, signature)) {
    throw new BundleRejectedError(
      `Bundle manifest for Version ${manifest.version} has a bad signature.`,
    );
  }
}

/**
 * Checks a snapshot end to end (signature, Workspace, then the file's hash) and returns its
 * bundle. `workspace` is the Workspace the SDK's key names; a snapshot file loaded with no key
 * is trusted for whichever Workspace signed it. Throws BundleRejectedError on anything it can't
 * vouch for, including malformed input.
 */
export function openSnapshot(
  snapshot: unknown,
  keys: TrustedKeys,
  workspace: string | undefined,
): Bundle {
  if (!isSnapshotShape(snapshot))
    throw new BundleRejectedError("Not a Livery bundle: malformed or unsigned manifest.");
  verifyManifest(snapshot.manifest, keys);
  if (workspace !== undefined && snapshot.manifest.workspace !== workspace) {
    throw new BundleRejectedError(
      `Bundle for Version ${snapshot.manifest.version} is signed for Workspace ${snapshot.manifest.workspace}, not Workspace ${workspace}, which this SDK reads.`,
    );
  }
  const sha256 = createHash("sha256").update(snapshot.bundle).digest("hex");
  if (sha256 !== snapshot.manifest.sha256) {
    throw new BundleRejectedError(
      `Bundle file for Version ${snapshot.manifest.version} doesn't match its signed SHA-256.`,
    );
  }
  return JSON.parse(snapshot.bundle) as Bundle;
}

function isSnapshotShape(value: unknown): value is BundleSnapshot {
  if (typeof value !== "object" || value === null) return false;
  const { manifest, bundle } = value as Record<string, unknown>;
  if (typeof bundle !== "string" || typeof manifest !== "object" || manifest === null) return false;
  const m = manifest as Record<string, unknown>;
  return (
    typeof m.format === "number" &&
    typeof m.workspace === "string" &&
    typeof m.version === "number" &&
    typeof m.sha256 === "string" &&
    typeof m.keyId === "string" &&
    typeof m.signature === "string"
  );
}
