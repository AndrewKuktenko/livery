import { createMemoryBundleStore, type BundleStore } from "./bundle-store.ts";
import { createMemoryImageStore, createR2ImageStore, type ImageStore } from "./image-store.ts";
import type { Env } from "../startup.ts";
import { createR2Bucket, createR2BundleStore, type R2Config } from "./r2.ts";

const R2_VARIABLES = [
  "LIVERY_R2_ENDPOINT",
  "LIVERY_R2_BUCKET",
  "LIVERY_R2_ACCESS_KEY_ID",
  "LIVERY_R2_SECRET_ACCESS_KEY",
] as const;

/** The public images bucket shares the endpoint and token with the bundle bucket. */
const IMAGE_VARIABLES = [
  "LIVERY_R2_ENDPOINT",
  "LIVERY_R2_IMAGES_BUCKET",
  "LIVERY_IMAGES_URL",
  "LIVERY_R2_ACCESS_KEY_ID",
  "LIVERY_R2_SECRET_ACCESS_KEY",
] as const;

/**
 * R2 when the LIVERY_R2_* variables are set (see docs/runbook.md). In production all four are
 * required, so a missing secret stops the deploy instead of keeping bundles in memory, where
 * they would vanish on restart. Locally, with none set, bundles stay in memory.
 */
export function bundleStoreFromEnv(
  env: Env,
  options: { production: boolean; fetch?: typeof fetch },
): BundleStore {
  const missing = R2_VARIABLES.filter((name) => !env[name]);
  if (missing.length === R2_VARIABLES.length && !options.production) {
    return createMemoryBundleStore();
  }
  if (missing.length > 0) throw new Error(`Set ${missing.join(", ")}`);
  return createR2BundleStore(r2Config(env, env.LIVERY_R2_BUCKET!, options.fetch));
}

/**
 * Uploaded images go to a public R2 bucket of their own (LIVERY_R2_IMAGES_BUCKET), served from
 * LIVERY_IMAGES_URL (its custom domain), with the same endpoint and token as bundles. Production
 * requires both, an https URL, and a bucket other than the private bundle bucket. Locally, with
 * neither set, images stay in memory and the API serves them at `<apiBaseUrl>/images`.
 */
export function imageStoreFromEnv(
  env: Env,
  options: { production: boolean; apiBaseUrl: string; fetch?: typeof fetch },
): ImageStore {
  if (!options.production && !env.LIVERY_R2_IMAGES_BUCKET && !env.LIVERY_IMAGES_URL) {
    return createMemoryImageStore(`${options.apiBaseUrl.replace(/\/+$/, "")}/images`);
  }
  const missing = IMAGE_VARIABLES.filter((name) => !env[name]);
  if (missing.length > 0) throw new Error(`Set ${missing.join(", ")}`);
  if (
    !URL.canParse(env.LIVERY_IMAGES_URL!) ||
    new URL(env.LIVERY_IMAGES_URL!).protocol !== "https:"
  ) {
    throw new Error("LIVERY_IMAGES_URL must be an https URL (the images bucket's public domain)");
  }
  if (env.LIVERY_R2_IMAGES_BUCKET === env.LIVERY_R2_BUCKET) {
    throw new Error("LIVERY_R2_IMAGES_BUCKET must not be the bundle bucket: it is public");
  }
  const bucket = createR2Bucket(r2Config(env, env.LIVERY_R2_IMAGES_BUCKET!, options.fetch));
  return createR2ImageStore(bucket, env.LIVERY_IMAGES_URL!);
}

/** One bucket, on the endpoint and token both buckets share (callers checked they are set). */
function r2Config(env: Env, bucket: string, fetch: typeof globalThis.fetch | undefined): R2Config {
  return {
    endpoint: env.LIVERY_R2_ENDPOINT!,
    bucket,
    accessKeyId: env.LIVERY_R2_ACCESS_KEY_ID!,
    secretAccessKey: env.LIVERY_R2_SECRET_ACCESS_KEY!,
    ...(fetch ? { fetch } : {}),
  };
}
