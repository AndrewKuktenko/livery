import { createLivery } from "liverymail";
import type * as templates from "./livery.templates.ts";

// #region readme
export const livery = createLivery<typeof templates>({
  apiKey: process.env.LIVERY_SEND_KEY!,
  onError(error, event) {
    // event.type is "poll" or "render". Neither argument holds recipient data.
    console.warn(`Livery ${event.type}: ${error.message}`);
  },
});
// #endregion
