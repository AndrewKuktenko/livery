import { livery } from "./livery.ts";

export async function sendExample() {
  // #region readme
  const result = await livery.send({
    template: "booking.confirmed",
    data: { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
    to: "Ada Penhallow <ada@example.com>",
  });

  if (result.ok) {
    console.log("sent", result.delivery.id, "from Version", result.version);
  } else {
    // "render": Livery's side (no bundle, unknown Template). "deliver": the adapter or provider.
    console.error(`couldn't send at the ${result.stage} stage:`, result.error.message);
  }
  // #endregion
  return result;
}
