/**
 * Where uploaded images (logos, header images) live, and the public URL each is served from.
 *
 * Keys are `<workspaceId>/<sha256>.<ext>`: the URL names the content, so an image is never
 * overwritten and its URL stays valid in every email ever sent (decision record:
 * docs/adr/0020-uploaded-images-live-in-a-public-bucket-under-content-addressed-urls.md).
 *
 * Production uses a public R2 bucket of its own (never the private bundle bucket) on its own
 * https domain; development and tests keep images in memory and the API serves them.
 */
import { removeUnder } from "./bundle-store.ts";
import { removeAllUnder, type R2Bucket } from "./r2.ts";

export interface StoredImage {
  bytes: Uint8Array;
  contentType: string;
}

/**
 * Where Livery hosts uploaded images, and their bytes: what the publish checks need of the store
 * (`imageCheckOptions`).
 */
export type ImageHost = Pick<ImageStore, "hostedAt" | "read">;

export interface ImageStore {
  /** The URL every stored image's URL starts with: `urlOf(key)` is `${hostedAt}/${key}`. */
  readonly hostedAt: string;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** A stored image's bytes, or undefined if there is no such key: the publish checks read them. */
  read(key: string): Promise<Uint8Array | undefined>;
  /**
   * Present when the API itself serves the images (`GET /images/<key>`): the in-memory store.
   * A public bucket serves them from its own domain instead.
   */
  get?: (key: string) => Promise<StoredImage | undefined>;
  /**
   * Removes every image uploaded under an Account's or a Workspace's ID, once it no longer exists
   * (stored-files.ts), and says how many went. Their URLs stop working, in emails already sent too.
   */
  removeAll(ownerId: string): Promise<number>;
}

export function imageObjectKey(workspaceId: string, sha256: string, extension: string): string {
  return `${workspaceId}/${sha256}.${extension}`;
}

export function imageUrl(store: ImageStore, key: string): string {
  return `${store.hostedAt}/${key}`;
}

/** Images in memory, served by the API under `hostedAt` (normally `<API origin>/images`). */
export function createMemoryImageStore(hostedAt: string): ImageStore {
  const images = new Map<string, StoredImage>();
  return {
    hostedAt: hostedAt.replace(/\/+$/, ""),
    async put(key, bytes, contentType) {
      images.set(key, { bytes, contentType });
    },
    async get(key) {
      return images.get(key);
    },
    async read(key) {
      return images.get(key)?.bytes;
    },
    async removeAll(ownerId) {
      return removeUnder(images, ownerId);
    },
  };
}

/** Images in a public R2 bucket whose custom domain (or r2.dev URL) is `hostedAt`. */
export function createR2ImageStore(bucket: R2Bucket, hostedAt: string): ImageStore {
  return {
    hostedAt: hostedAt.replace(/\/+$/, ""),
    put: (key, bytes, contentType) => bucket.put(key, bytes, contentType),
    read: (key) => bucket.get(key),
    removeAll: (ownerId) => removeAllUnder(bucket, ownerId),
  };
}
