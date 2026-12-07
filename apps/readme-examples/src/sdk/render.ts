import { livery } from "./livery.ts";

export async function renderExample() {
  // #region readme
  const email = await livery.render({
    template: "booking.confirmed",
    data: { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
    locale: "fr-CA", // tries fr-CA, then fr, then en-US
  });
  // email.subject: "Réservation B-1042 confirmée"
  // email.html:    the whole email, ready to send
  // email.text:    its plain-text version, starting "Bonjour Ada, à bientôt pour 3 nuits."
  // email.from:    { name: "Roomwick", address: "bookings@roomwick.example" }, from the Theme
  // email.replyTo: { address: "help@roomwick.example" }, the same shape, from the Theme
  // email.locale:  "fr", the first locale in the chain that has copy
  // email.version: 1, the published Version that rendered
  // #endregion
  return email;
}

export async function unknownLocaleExample() {
  // #region readme
  const email = await livery.render({
    template: "booking.confirmed",
    data: { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
    locale: "french", // not a locale tag
  });
  // email.unknownLocale: "french", so en-US rendered
  // #endregion
  return email;
}
