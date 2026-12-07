import {
  clearAccountThemeField,
  getAccountImageUploads,
  getAccountTheme,
  IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  setAccountThemeField,
  themeValueProblem,
  uploadAccountImage,
} from "@livery/contract";
import { bodyLimit } from "hono/body-limit";
import {
  clearAccountThemeField as clearField,
  readAccountTheme,
  setAccountThemeField as setField,
} from "../account-theme.ts";
import { errorBody, gate, type App, type AppDeps } from "../context.ts";
import { requireAccount } from "./accounts.ts";
import { FORM_OVERHEAD_BYTES, storeImage, tooLarge, unsupported } from "./images.ts";

/**
 * The Account's Theme, which new Workspaces start with (docs/adr/0063), and its logo's upload:
 * its Owners and Admins only. GETs are gated in routes/accounts.ts.
 */
export function registerAccountThemeRoutes(app: App, { db, images }: AppDeps): void {
  for (const route of [setAccountThemeField, clearAccountThemeField, uploadAccountImage]) {
    gate(app, route, requireAccount(db, "manageTheme"));
  }
  gate(
    app,
    uploadAccountImage,
    bodyLimit({
      maxSize: MAX_IMAGE_BYTES + FORM_OVERHEAD_BYTES,
      onError: (c) => c.json(tooLarge(), 413),
    }),
  );

  app.openapi(getAccountTheme, async (c) => {
    return c.json(await readAccountTheme(db, c.req.valid("param").accountId), 200);
  });

  app.openapi(setAccountThemeField, async (c) => {
    const { accountId, field } = c.req.valid("param");
    const { value } = c.req.valid("json");
    const problem = themeValueProblem(field, value);
    if (problem) return c.json(errorBody("invalid_request", problem), 400);
    await setField(db, accountId, field, value);
    return c.json({ field, value }, 200);
  });

  app.openapi(clearAccountThemeField, async (c) => {
    const { accountId, field } = c.req.valid("param");
    await clearField(db, accountId, field);
    return c.body(null, 204);
  });

  app.openapi(getAccountImageUploads, (c) =>
    c.json(
      {
        hostedAt: images.hostedAt,
        maxBytes: MAX_IMAGE_BYTES,
        contentTypes: Object.keys(IMAGE_TYPES),
      },
      200,
    ),
  );

  // Stored under the Account's ID, as a Workspace's are under its own (docs/adr/0020).
  app.openapi(uploadAccountImage, async (c) => {
    const { accountId } = c.req.valid("param");
    const stored = await storeImage(images, accountId, c.req.valid("form").file);
    if (stored === "too_large") return c.json(tooLarge(), 413);
    if (stored === "unsupported") return c.json(unsupported(), 415);
    return c.json(stored, 201);
  });
}
