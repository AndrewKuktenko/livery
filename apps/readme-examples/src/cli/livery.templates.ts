// #region readme
import { defineTemplate } from "liverymail";
import { upgrade } from "./schemas.ts"; // with the .ts extension

export const bookingUpgraded = defineTemplate({
  key: "booking.upgraded",
  schema: upgrade,
  sample: { firstName: "Ada", reference: "B-1042", room: "suite" },
});
// #endregion
