// #region readme
import { defineTemplate } from "liverymail";
import { z } from "zod";

export const guestWelcome = defineTemplate({
  key: "guest.welcome",
  schema: z.object({ firstName: z.string() }),
  sample: { firstName: "Ada" },
});
// #endregion
