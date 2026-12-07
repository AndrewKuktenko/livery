import { defineTemplate } from "liverymail";
import { z } from "zod";

export const guestWelcome = defineTemplate({
  key: "guest.welcome",
  // #region readme
  schema: z.object({ givenName: z.string() }),
  sample: { givenName: "Ada" },
  // #endregion
});
