// #region readme
import { createLivery } from "liverymail";
import type * as templates from "./livery.templates.ts";

const livery = createLivery<typeof templates>({ snapshot: "livery.snapshot.json", strict: true });

// Throws if a Slot reads a variable this data lacks.
const email = await livery.render({
  template: "booking.confirmed",
  data: { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
});
// #endregion

export { email, livery };
