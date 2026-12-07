/**
 * Prints a new Ed25519 bundle signing key: the private JWK for LIVERY_SIGNING_KEY (keep it
 * secret) and the public half for the SDK's LIVERY_PUBLIC_KEYS. See docs/adr/0008-signed-bundle-manifests.md.
 *
 *   pnpm --filter @livery/api signing-key --key-id livery-2026-11
 */
import { parseArgs } from "node:util";
import { createBundleSigner, generateSigningKey } from "./signing.ts";

const { values } = parseArgs({ options: { "key-id": { type: "string" } } });
const keyId = values["key-id"] ?? `livery-${new Date().toISOString().slice(0, 10)}`;
const key = generateSigningKey(keyId);
console.log(
  JSON.stringify({
    LIVERY_SIGNING_KEY: JSON.stringify(key),
    publicKeys: createBundleSigner(key).publicKeys,
  }),
);
