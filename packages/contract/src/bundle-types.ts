/**
 * The bundle, manifest and snapshot shapes as plain types, with no imports, so the published
 * SDK's declarations don't depend on Zod. bundle.ts checks at compile time that its Zod
 * schemas describe exactly these types; change both together. The SDK and render import them
 * as `@livery/contract/bundle-types` (docs/adr/0018-published-packages-vendor-workspace-code.md).
 */

export interface BundleEmail {
  /** Liquid source of the subject line. */
  subject: string;
  /** Compiled HTML with the Slots' Liquid left intact. */
  html: string;
  /** Plain-text alternative generated from `html` at publish, with the same Liquid left intact. */
  text: string;
}

export interface BundleTemplate {
  /** One compiled email per locale, always including en-US. */
  locales: Record<string, BundleEmail>;
}

export interface BundleEntry {
  /** Resolved Theme fields (sender fields are read from here). */
  theme: Record<string, string>;
  templates: Record<string, BundleTemplate>;
}

export interface Bundle {
  format: 1;
  version: number;
  /** The Workspace's Theme and emails. */
  default: BundleEntry;
  /**
   * The Workspace's details, which Slots read as `workspace.<key>`.
   * Absent in bundles published before Slots could read them; the SDK reads those as empty.
   */
  workspace?: Record<string, string>;
}

export interface BundleManifest {
  format: 1;
  /** The Workspace this bundle was published for. Signed, so it can't be replayed elsewhere. */
  workspace: string;
  version: number;
  /** Content address of the bundle file. */
  sha256: string;
  /** Which Livery signing key signed this manifest. */
  keyId: string;
  /** Ed25519 signature (base64url) over `manifestSigningPayload(manifest)`. */
  signature: string;
}

/** A published bundle in one file: the signed manifest plus the bundle file's exact text. */
export interface BundleSnapshot {
  manifest: BundleManifest;
  bundle: string;
}
