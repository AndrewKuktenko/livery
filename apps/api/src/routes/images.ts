import { createHash } from "node:crypto";
import {
  getImageUploads,
  IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  uploadImage,
  type ImageType,
  type UploadedImage,
} from "@livery/contract";
import { bodyLimit } from "hono/body-limit";
import { errorBody, type App, type AppDeps } from "../context.ts";
import { imageObjectKey, imageUrl, type ImageStore } from "../storage/image-store.ts";

/**
 * Image uploads: any member who can edit drafts uploads a logo or header image and gets back a
 * permanent URL, which the editor then sets on a Theme field. The file's bytes decide its type,
 * never the name or the Content-Type the browser sent.
 */
export function registerImageRoutes(app: App, { images }: AppDeps): void {
  app.openapi(getImageUploads, (c) =>
    c.json(
      {
        hostedAt: images.hostedAt,
        maxBytes: MAX_IMAGE_BYTES,
        contentTypes: Object.keys(IMAGE_TYPES),
      },
      200,
    ),
  );

  // Stops reading a request once it can't hold an image under the limit, before parsing it.
  app.post(
    uploadImage.path,
    bodyLimit({
      maxSize: MAX_IMAGE_BYTES + FORM_OVERHEAD_BYTES,
      onError: (c) => c.json(tooLarge(), 413),
    }),
  );

  app.openapi(uploadImage, async (c) => {
    const stored = await storeImage(images, c.get("workspaceId"), c.req.valid("form").file);
    if (stored === "too_large") return c.json(tooLarge(), 413);
    if (stored === "unsupported") return c.json(unsupported(), 415);
    return c.json(stored, 201);
  });

  // The in-memory store's images are served by the API itself (development and tests).
  const { get } = images;
  if (get) {
    app.get("/images/:workspaceId/:file", async (c) => {
      const image = await get(`${c.req.param("workspaceId")}/${c.req.param("file")}`);
      if (!image) return c.json(errorBody("not_found", "No such image"), 404);
      return c.body(image.bytes as Uint8Array<ArrayBuffer>, 200, {
        "content-type": image.contentType,
        "cache-control": "public, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
      });
    });
  }
}

/**
 * Stores an uploaded file if it's an image an upload may be, under a URL that names its content.
 * Members (`POST /v1/images`) and an Account's Owners and Admins (`POST /v1/accounts/{accountId}/images`, under the Account's ID) upload through this.
 */
export async function storeImage(
  images: ImageStore,
  workspaceId: string,
  file: File,
): Promise<UploadedImage | "too_large" | "unsupported"> {
  if (file.size > MAX_IMAGE_BYTES) return "too_large";
  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentType = sniffImageType(bytes);
  if (!contentType) return "unsupported";
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const key = imageObjectKey(workspaceId, sha256, IMAGE_TYPES[contentType]);
  await images.put(key, bytes, contentType);
  return { url: imageUrl(images, key), contentType, bytes: bytes.byteLength };
}

export function unsupported() {
  return errorBody("unsupported_image", "Upload a PNG, JPEG or GIF image.");
}

/** Room for the multipart boundary and part headers around the file. */
export const FORM_OVERHEAD_BYTES = 16 * 1024;

export function tooLarge() {
  const limit = `${String(MAX_IMAGE_BYTES / 1_000_000)} MB`;
  return errorBody("image_too_large", `Images can be up to ${limit}. Upload a smaller file.`);
}

/** The image type the file's first bytes announce, if it's one an upload may be. */
export function sniffImageType(bytes: Uint8Array): ImageType | undefined {
  const startsWith = (...signature: number[]) => signature.every((byte, i) => bytes[i] === byte);
  if (startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (startsWith(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (startsWith(0x47, 0x49, 0x46, 0x38) && (bytes[4] === 0x37 || bytes[4] === 0x39)) {
    return bytes[5] === 0x61 ? "image/gif" : undefined;
  }
  return undefined;
}
