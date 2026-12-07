import { createLivery } from "liverymail";
import type * as templates from "./livery.templates.ts";

// #region readme
export const livery = createLivery<typeof templates>({
  apiKey: process.env.LIVERY_SEND_KEY!,
  baseUrl: "http://localhost:8787",
  publicKeys: JSON.parse(process.env.LIVERY_PUBLIC_KEYS!),
});
// #endregion
