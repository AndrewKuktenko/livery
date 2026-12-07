import { createRoute, z } from "@hono/zod-openapi";
import type * as Plain from "./bundle-types.ts";
import { ErrorBody } from "./errors.ts";
import { Locale } from "./slot.ts";
import { TemplateKey } from "./template.ts";

/**
 * A published bundle: everything the SDK needs to render every Template, with no further
 * network calls. HTML and subjects hold Liquid placeholders that the SDK fills at send time.
 */
export const BUNDLE_FORMAT = 1;

export const BundleEmail = z
  .object({
    /** Liquid source of the subject line. */
    subject: z.string(),
    /** Compiled HTML with the Slots' Liquid left intact. */
    html: z.string(),
    /** Plain-text alternative generated from `html` at publish, with the same Liquid left intact. */
    text: z.string(),
  })
  .openapi("BundleEmail");

export const BundleTemplate = z
  .object({
    /**
     * One compiled email per locale that any of the Template's Slots has a value in, each with
     * its Slots already resolved along that locale's chain. Always holds en-US. The SDK picks
     * the first locale in the recipient's chain that is present here.
     */
    locales: z.record(Locale, BundleEmail),
  })
  .openapi("BundleTemplate");

export const BundleEntry = z
  .object({
    /** Resolved Theme fields (sender fields are read from here). */
    theme: z.record(z.string(), z.string()),
    templates: z.record(TemplateKey, BundleTemplate),
  })
  .openapi("BundleEntry");

export const Bundle = z
  .object({
    format: z.literal(BUNDLE_FORMAT),
    version: z.number().int().positive(),
    /** The Workspace's Theme and emails. */
    default: BundleEntry,
    /** The Workspace's details, which Slots read as `workspace.<key>`. Absent in older bundles. */
    workspace: z.record(z.string(), z.string()).optional(),
  })
  .openapi("Bundle");

export const BundleManifest = z
  .object({
    format: z.literal(BUNDLE_FORMAT),
    /** The Workspace this bundle was published for. Signed, so it can't be replayed elsewhere. */
    workspace: z.uuid(),
    version: z.number().int().positive(),
    /** Content address of the bundle file; fetch it from `/v1/bundle/files/{sha256}`. */
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    /** Which Livery signing key signed this manifest. The SDK trusts a fixed set of key IDs. */
    keyId: z.string().min(1),
    /** Ed25519 signature (base64url) over `manifestSigningPayload(manifest)`. */
    signature: z.string().min(1),
  })
  .openapi("BundleManifest");

/**
 * A published bundle in one file, verifiable with no network: the signed manifest plus the
 * bundle file's exact text (its SHA-256 is `manifest.sha256`). `livery snapshot` writes this,
 * and the SDK's disk cache uses the same format.
 */
export const BundleSnapshot = z
  .object({
    manifest: BundleManifest,
    bundle: z.string(),
  })
  .openapi("BundleSnapshot");

/**
 * Which Workspace's bundle: its ID or slug. An Account send key names one on every call; a
 * Workspace key needs none, and is refused if it names another.
 */
const workspaceQuery = z.object({
  workspace: z.string().optional().openapi({ example: "maple-court" }),
});

export const getBundleManifest = createRoute({
  method: "get",
  path: "/v1/bundle",
  summary: "The Workspace's current published bundle manifest",
  request: {
    headers: z.object({ "if-none-match": z.string().optional() }),
    query: workspaceQuery,
  },
  responses: {
    200: {
      description: "The manifest. The ETag header identifies the published bundle.",
      content: { "application/json": { schema: BundleManifest } },
    },
    304: { description: "The bundle has not changed since the ETag in If-None-Match." },
    404: {
      description: "Nothing has been published yet.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export const getBundleFile = createRoute({
  method: "get",
  path: "/v1/bundle/files/{sha256}",
  summary: "A content-addressed bundle file",
  request: {
    params: z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
    query: workspaceQuery,
  },
  responses: {
    200: {
      description: "The bundle. Immutable: cache it forever.",
      content: { "application/json": { schema: Bundle } },
    },
    404: {
      description: "No such bundle in this Workspace.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

// The types are the plain ones in bundle-types.ts (the published SDK can't depend on Zod).
// These checks fail to compile if a schema above stops describing exactly its type.
export type Bundle = Plain.Bundle;
export type BundleEntry = Plain.BundleEntry;
export type BundleTemplate = Plain.BundleTemplate;
export type BundleEmail = Plain.BundleEmail;
export type BundleManifest = Plain.BundleManifest;
export type BundleSnapshot = Plain.BundleSnapshot;

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
export type SchemasMatchBundleTypes = [
  Assert<Same<z.infer<typeof Bundle>, Bundle>>,
  Assert<Same<z.infer<typeof BundleEntry>, BundleEntry>>,
  Assert<Same<z.infer<typeof BundleTemplate>, BundleTemplate>>,
  Assert<Same<z.infer<typeof BundleEmail>, BundleEmail>>,
  Assert<Same<z.infer<typeof BundleManifest>, BundleManifest>>,
  Assert<Same<z.infer<typeof BundleSnapshot>, BundleSnapshot>>,
];
