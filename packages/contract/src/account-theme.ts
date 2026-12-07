import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";
import { ImageUploads, MAX_IMAGE_BYTES, UploadedImage } from "./image.ts";
import { DraftValue } from "./theme.ts";

/**
 * An Account's Theme (docs/adr/0063): the logo, colours, font and sender every new Workspace of
 * the Account starts with. Creating a Workspace copies its fields into the Workspace's Theme as
 * drafts; nothing links them afterwards. The editor calls it the Account's Brand.
 */
export const ACCOUNT_THEME_FIELDS = [
  "logoUrl",
  "primaryColor",
  "backgroundColor",
  "cardColor",
  "emailWidth",
  "cardRadius",
  "cardBorderWidth",
  "cardBorderColor",
  "cardPadding",
  "cardMargin",
  "textColor",
  "fontFamily",
  "senderName",
  "senderAddress",
  "replyTo",
] as const;

export const AccountThemeField = z.enum(ACCOUNT_THEME_FIELDS).openapi({ example: "primaryColor" });

export const AccountTheme = z
  .object({
    fields: z.partialRecord(AccountThemeField, z.string()),
    /** What a field left empty is in a new Workspace: Livery's default, for those that have one. */
    defaults: z.partialRecord(AccountThemeField, z.string()),
  })
  .openapi("AccountTheme");

const errors = {
  400: { description: "Invalid input.", content: { "application/json": { schema: ErrorBody } } },
  401: { description: "Not signed in.", content: { "application/json": { schema: ErrorBody } } },
  403: {
    description: "Your Account role can't change it.",
    content: { "application/json": { schema: ErrorBody } },
  },
  404: {
    description: "No such Account, or you aren't its Owner or Admin.",
    content: { "application/json": { schema: ErrorBody } },
  },
};

const accountParam = z.object({ accountId: z.string() });
const fieldParam = accountParam.extend({ field: AccountThemeField });

export const getAccountTheme = createRoute({
  method: "get",
  path: "/v1/accounts/{accountId}/theme",
  summary: "The Theme the Account's new Workspaces start with (its Owners and Admins)",
  request: { params: accountParam },
  responses: {
    200: {
      description: "The fields it sets.",
      content: { "application/json": { schema: AccountTheme } },
    },
    ...errors,
  },
});

export const setAccountThemeField = createRoute({
  method: "put",
  path: "/v1/accounts/{accountId}/theme/{field}",
  summary:
    "Set a field of the Theme new Workspaces start with (Workspaces made before keep theirs)",
  request: {
    params: fieldParam,
    body: { required: true, content: { "application/json": { schema: DraftValue } } },
  },
  responses: {
    200: {
      description: "The field as set.",
      content: {
        "application/json": { schema: z.object({ field: AccountThemeField, value: z.string() }) },
      },
    },
    ...errors,
  },
});

export const clearAccountThemeField = createRoute({
  method: "delete",
  path: "/v1/accounts/{accountId}/theme/{field}",
  summary: "Clear a field: new Workspaces start with Livery's default for it",
  request: { params: fieldParam },
  responses: { 204: { description: "Cleared." }, ...errors },
});

export const getAccountImageUploads = createRoute({
  method: "get",
  path: "/v1/accounts/{accountId}/images",
  summary: "What an Account's image upload accepts, and where uploaded images are hosted",
  request: { params: accountParam },
  responses: {
    200: {
      description: "Upload limits.",
      content: { "application/json": { schema: ImageUploads } },
    },
    ...errors,
  },
});

export const uploadAccountImage = createRoute({
  method: "post",
  path: "/v1/accounts/{accountId}/images",
  summary: `Upload an image of the Account's, its logo or one in a common Template (PNG, JPEG or GIF, up to ${String(MAX_IMAGE_BYTES / 1_000_000)} MB) and get its permanent URL`,
  request: {
    params: accountParam,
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
    ...errors,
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

export type AccountThemeField = z.infer<typeof AccountThemeField>;
export type AccountTheme = z.infer<typeof AccountTheme>;
