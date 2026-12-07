import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { BundleManifest, BundleSnapshot } from "@livery/contract";
import { request, requestText, type ApiConnection } from "./api.ts";
import type { Output } from "./output.ts";

/**
 * Writes the Workspace's current published bundle to one file: the signed manifest plus the
 * bundle's exact text. The SDK loads it with `createLivery({ snapshot })` and verifies the
 * signature itself, so the file can be committed or handed to CI and never needs the network.
 */
export async function snapshot(options: {
  out: string;
  cwd: string;
  api: ApiConnection;
}): Promise<Output> {
  const manifest = await request<BundleManifest>(options.api, "GET", "/v1/bundle");
  // The exact text, so the SDK's hash check against the signed manifest passes.
  const bundle = await requestText(options.api, "GET", `/v1/bundle/files/${manifest.sha256}`);
  const file = resolve(options.cwd, options.out);
  const body: BundleSnapshot = { manifest, bundle };
  await writeFile(file, `${JSON.stringify(body)}\n`);
  return {
    json: { file, version: manifest.version },
    text: `Wrote Version ${manifest.version} to ${file}. Load it with createLivery({ snapshot }).`,
  };
}
