// #region readme
import { smtpAdapter } from "@liverymail/send-smtp";
import { createLivery } from "liverymail";

export const livery = createLivery({
  apiKey: process.env.LIVERY_SEND_KEY!,
  adapter: smtpAdapter(process.env.SMTP_URL!), // such as smtps://user:pass@smtp.example.com:465
});
// #endregion

export async function rejectedExample() {
  // #region readme
  const result = await livery.send({
    template: "booking.confirmed",
    data: { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
    to: ["ada@example.com", "grace@example.com"],
  });

  if (result.ok && result.delivery.rejected) {
    // The server took the email for the others and refused these.
    console.warn("SMTP refused", result.delivery.rejected);
  }
  // #endregion
  return result;
}
