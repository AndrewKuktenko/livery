import { createPrivateKey, generateKeyPairSync, sign, type JsonWebKey } from "node:crypto";
import { manifestSigningPayload, type BundleManifest } from "@livery/contract";

/**
 * Signs bundle manifests at publish, so the SDK runs only what this API published even if the
 * bucket or CDN in between is compromised. See docs/adr/0008-signed-bundle-manifests.md.
 */
export interface BundleSigner {
  readonly keyId: string;
  /** The public half in the SDK's `publicKeys` format: `{ [keyId]: raw key, base64url }`. */
  readonly publicKeys: Readonly<Record<string, string>>;
  sign(manifest: Omit<BundleManifest, "keyId" | "signature">): BundleManifest;
}

/** An Ed25519 private key as a JWK, with its key ID in `kid`. This is LIVERY_SIGNING_KEY. */
export interface SigningKeyJwk extends JsonWebKey {
  kty: "OKP";
  crv: "Ed25519";
  kid: string;
  d: string;
  x: string;
}

export function createBundleSigner(jwk: SigningKeyJwk): BundleSigner {
  if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || !jwk.kid || !jwk.d || !jwk.x) {
    throw new Error("The signing key must be an Ed25519 private JWK with kid, d and x.");
  }
  const privateKey = createPrivateKey({ key: jwk, format: "jwk" });
  return {
    keyId: jwk.kid,
    publicKeys: { [jwk.kid]: jwk.x },
    sign(manifest) {
      const signature = sign(null, manifestSigningPayload(manifest), privateKey);
      return { ...manifest, keyId: jwk.kid, signature: signature.toString("base64url") };
    },
  };
}

export function generateSigningKey(keyId: string): SigningKeyJwk {
  const { privateKey } = generateKeyPairSync("ed25519");
  return { ...(privateKey.export({ format: "jwk" }) as SigningKeyJwk), kid: keyId };
}

/** Parses LIVERY_SIGNING_KEY (a JSON private JWK, as printed by `pnpm signing-key`). */
export function signerFromEnv(value: string): BundleSigner {
  return createBundleSigner(JSON.parse(value) as SigningKeyJwk);
}
