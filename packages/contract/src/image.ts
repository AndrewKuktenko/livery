import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";

/**
 * Image types an upload may be, with the file extension its URL ends in. Only formats every
 * major inbox shows: no SVG (Gmail and Outlook drop it) and no WebP (desktop Outlook can't).
 */
export const IMAGE_TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
} as const;

export type ImageType = keyof typeof IMAGE_TYPES;

/** The largest upload, in bytes. Email images load on phones over mobile data. */
export const MAX_IMAGE_BYTES = 1_000_000;

export const UploadedImage = z
  .object({
    url: z.url().openapi({
      description:
        "Where the image is served from. The URL names the content, so it never changes or breaks.",
    }),
    contentType: z.enum(Object.keys(IMAGE_TYPES) as [ImageType, ...ImageType[]]),
    bytes: z.number().int(),
  })
  .openapi("UploadedImage");

export const ImageUploads = z
  .object({
    hostedAt: z.url().openapi({
      description: "Every uploaded image's URL starts with this; any other image URL is external.",
    }),
    maxBytes: z.number().int(),
    contentTypes: z.array(z.string()),
  })
  .openapi("ImageUploads");

export const getImageUploads = createRoute({
  method: "get",
  path: "/v1/images",
  summary: "What an image upload accepts, and where uploaded images are hosted",
  responses: {
    200: {
      description: "Upload limits.",
      content: { "application/json": { schema: ImageUploads } },
    },
  },
});

export const uploadImage = createRoute({
  method: "post",
  path: "/v1/images",
  summary:
    "Upload a logo or header image (PNG, JPEG or GIF). Returns a permanent URL to set on a Theme field.",
  request: {
    body: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: z.object({ file: z.file().openapi({ type: "string", format: "binary" }) }),
        },
      },
    },
  },
  responses: {
    201: {
      description: "The stored image.",
      content: { "application/json": { schema: UploadedImage } },
    },
    400: { description: "Invalid input.", content: { "application/json": { schema: ErrorBody } } },
    413: {
      description: "The image is larger than the upload limit.",
      content: { "application/json": { schema: ErrorBody } },
    },
    415: {
      description: "The file isn't a PNG, JPEG or GIF.",
      content: { "application/json": { schema: ErrorBody } },
    },
  },
});

export type UploadedImage = z.infer<typeof UploadedImage>;
export type ImageUploads = z.infer<typeof ImageUploads>;
