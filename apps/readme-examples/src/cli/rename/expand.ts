import { defineTemplate } from "liverymail";
import { z } from "zod";

export const guestWelcome = defineTemplate({
  key: "guest.welcome",
  // #region readme
  schema: z.object({ firstName: z.string(), givenName: z.string() }),
  sample: { firstName: "Ada", givenName: "Ada" },
  // #endregion
});
