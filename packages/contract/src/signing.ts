/**
 * The exact bytes a bundle manifest's Ed25519 signature covers. The API signs them at publish
 * and the SDK verifies them before loading a bundle, so both import this one definition.
 *
 * No imports on purpose: the SDK loads this at runtime as `@livery/contract/signing` without
 * pulling in Zod.
 */
export function manifestSigningPayload(manifest: {
  format: number;
  version: number;
  sha256: string;
  workspace: string;
}): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify([
      "livery.bundle-manifest",
      manifest.format,
      manifest.workspace,
      manifest.version,
      manifest.sha256,
    ]),
  );
}
